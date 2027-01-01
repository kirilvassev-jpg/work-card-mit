// api-proxy — Работни карти (списък на разрешените операции + код на устройството)
// Ползват я само: 1) общият таблет/телефон на механиците, 2) Power Automate с x-sync-token.
// Офисът работи през api-proxy-v2.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
// Ключ за Power Automate (сървър-към-сървър). Пази се като Secret с име WORKCARD_SYNC_TOKEN.
const SYNC_TOKEN = Deno.env.get("WORKCARD_SYNC_TOKEN") || "";

// Код на устройството: когато Secret WC_REQUIRE_DEVICE е "1", таблетът трябва да е регистриран.
const REQUIRE_DEVICE = Deno.env.get("WC_REQUIRE_DEVICE") === "1";
const TOKEN_SECRET = Deno.env.get("DRIVER_TOKEN_SECRET") || "";
const DEVICE_APP = "work-cards-device"; // app в таблицата driver_pins
const DEVICE_DAYS = 90;

const ALLOWED_ORIGINS = [
  "https://kirilvassev-jpg.github.io",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

const rateLimitMap = new Map<string, { count: number; resetTime: number }>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(ip);
  if (!entry || now > entry.resetTime) {
    rateLimitMap.set(ip, { count: 1, resetTime: now + 60000 });
    return false;
  }
  entry.count++;
  return entry.count > 100;
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// ───────── Power Automate: само четене за архива и маркиране „synced“ ─────────
function syncAllowed(path: string, method: string, body: unknown): boolean {
  const table = path.split("?")[0];
  if (method === "GET") {
    return ["v_work_cards_export", "service_requests", "work_cards", "work_card_materials", "request_log"].includes(table);
  }
  if (method === "PATCH" && (table === "work_cards" || table === "service_requests")) {
    return onlyFields(body, ["synced"]);
  }
  return false;
}

// ───────── Механици: точно операциите, които таблетът ползва. Всичко друго се отказва. ─────────
const ID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

const MECHANIC_GET = [
  // Списъци (механици, материали, дейности)
  /^nomenclatures\?limit=1$/,
  /^nomenclatures\?(group_name=eq\.mechanics&)?is_active=eq\.true&order=sort_order$/,
  // Задачи
  /^service_requests\?status=in\.\(Разпределена,В изпълнение\)(&order=priority\.desc,created_at\.desc)?$/,
  /^service_requests\?status=eq\.Изпълнена&completed_at=gte\.\d{4}-\d{2}-\d{2}$/,
  new RegExp(`^service_requests\\?id=eq\\.${ID}&select=id,work_card_id,status$`),
  new RegExp(`^service_requests\\?id=eq\\.${ID}&select=request_number,client_name,company_name,client_phone,brand,model,vehicle,reg_number,year_of_manufacture,frame_number,km_hours,description,activity_type,photo_data$`),
  // История на машината
  /^work_cards\?select=id,work_date,activity_type,services,repair_type,repair_description,mechanic,reg_number,other_materials,has_materials&order=work_date\.desc&limit=1000$/,
  new RegExp(`^work_card_materials\\?select=work_card_id,item_type,quantity,unit&work_card_id=in\\.\\(${ID}(,${ID}){0,9}\\)$`),
  // Проверка дали записът вече съществува (при повторен опит)
  new RegExp(`^(work_cards|work_card_materials|work_card_log|request_log)\\?id=eq\\.${ID}$`),
];

const LOG_FIELDS = ["id", "action", "performed_by", "details"];
const MECHANIC_POST: Record<string, string[]> = {
  work_cards: [
    "id", "mechanic", "work_date", "vehicle", "reg_number", "km_hours", "client", "activity_type", "services",
    "repair_systems", "repair_type", "repair_description", "has_materials", "work_hours", "other_materials",
    "km_traveled", "notes", "request_id",
  ],
  work_card_materials: ["id", "work_card_id", "category", "item_type", "quantity", "unit"],
  work_card_log: [...LOG_FIELDS, "work_card_id"],
  request_log: [...LOG_FIELDS, "request_id"],
};

const PATCH_REQUEST = new RegExp(`^service_requests\\?id=eq\\.${ID}$`);

function onlyFields(body: unknown, allowed: string[]): body is Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const keys = Object.keys(body);
  return keys.length > 0 && keys.every((k) => allowed.includes(k));
}

function mechanicAllowed(path: string, method: string, body: unknown): boolean {
  if (method === "GET") return MECHANIC_GET.some((re) => re.test(path));
  if (method === "POST") return Object.hasOwn(MECHANIC_POST, path) && onlyFields(body, MECHANIC_POST[path]);
  if (method === "PATCH" && PATCH_REQUEST.test(path)) {
    // Започване на задача
    if (onlyFields(body, ["status", "started_at", "updated_at"])) return body.status === "В изпълнение";
    // Приключване с работна карта
    if (onlyFields(body, ["status", "work_card_id", "completed_at", "updated_at"])) {
      return body.status === "Изпълнена" && new RegExp(`^${ID}$`).test(String(body.work_card_id ?? ""));
    }
  }
  return false; // вкл. всяко DELETE
}

// ───────── Пропуск на устройството (HMAC-SHA256, 90 дни) ─────────
const enc = new TextEncoder();
const b64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlDecode = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const hmacKey = () =>
  crypto.subtle.importKey("raw", enc.encode(TOKEN_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
// Подписът включва името на приложението: пропуск на шофьор не важи тук и обратно.
const signed = (payload: string) => enc.encode(DEVICE_APP + "." + payload);

async function makeDeviceToken(name: string): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify({ d: name, exp: Math.floor(Date.now() / 1000) + DEVICE_DAYS * 86400 })));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(), signed(payload)));
  return payload + "." + b64url(sig);
}

async function rpc(name: string, args: unknown): Promise<unknown> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`rpc ${name}: ${res.status}`);
  return await res.json();
}

// Името от валиден пропуск на активно устройство, иначе null. Спряно устройство се отказва до 1 минута.
const activeCache = new Map<string, number>();
async function readDevice(token: string): Promise<string | null> {
  if (!TOKEN_SECRET || !token || token.length > 2000) return null;
  let name = "";
  try {
    const [p, s] = token.split(".");
    if (!p || !s || !(await crypto.subtle.verify("HMAC", await hmacKey(), b64urlDecode(s), signed(p)))) return null;
    const data = JSON.parse(new TextDecoder().decode(b64urlDecode(p)));
    if (typeof data.d !== "string" || !(data.exp > Date.now() / 1000)) return null;
    name = data.d;
  } catch { return null; }
  if ((activeCache.get(name) ?? 0) > Date.now()) return name;
  if ((await rpc("is_device_active", { p_name: name, p_app: DEVICE_APP })) !== true) return null;
  activeCache.set(name, Date.now() + 60000);
  return name;
}

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : "",
    "Access-Control-Allow-Headers": "content-type, authorization, x-device-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

Deno.serve(async (req: Request) => {
  const cors = getCorsHeaders(req);
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: cors });

  const syncHeader = req.headers.get("x-sync-token") || "";
  const isSync = !!SYNC_TOKEN && safeEqual(syncHeader, SYNC_TOKEN);
  if (syncHeader && !isSync) return reply(401, { error: "Invalid sync token" });

  if (!isSync) {
    if (!cors["Access-Control-Allow-Origin"]) return reply(403, { error: "Forbidden" });
    const ip = req.headers.get("x-forwarded-for") || req.headers.get("cf-connecting-ip") || "unknown";
    if (isRateLimited(ip)) return reply(429, { error: "Too many requests" });
  }

  try {
    const input = await req.json();

    // Регистрация на устройство: име + 8-цифрен код → пропуск
    if (!isSync && input?.action === "register-device") {
      const name = String(input.name ?? "").trim();
      const code = String(input.code ?? "");
      if (!name || name.length > 100 || !/^\d{8}$/.test(code)) return reply(400, { error: "bad_input" });
      if (!TOKEN_SECRET) return reply(500, { error: "not_configured" });
      const result = await rpc("verify_driver_pin", { p_name: name, p_pin: code, p_app: DEVICE_APP });
      console.log("[api-proxy] регистрация на устройство:", name, result);
      if (result === "ok") return reply(200, { token: await makeDeviceToken(name), name });
      if (result === "locked") return reply(423, { error: "locked" });
      return reply(401, { error: "wrong_code" });
    }

    const { path, method = "GET", body } = input;
    if (!path || typeof path !== "string") return reply(400, { error: "Missing path" });

    const allowed = isSync ? syncAllowed(path, method, body) : mechanicAllowed(path, method, body);
    if (!allowed) {
      console.warn("[api-proxy] отказано:", isSync ? "sync" : "механик", method, path.split("?")[0].slice(0, 60));
      return reply(403, { error: "Not allowed" });
    }

    // „limit=1“ е само събуждане на функцията от страницата за вход
    if (REQUIRE_DEVICE && !isSync && path !== "nomenclatures?limit=1") {
      if (!(await readDevice(req.headers.get("x-device-token") || ""))) return reply(401, { error: "device_required" });
    }

    const headers: Record<string, string> = {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    };
    if (method !== "GET") headers["Prefer"] = "return=representation";

    const upstream = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      method,
      headers,
      body: method === "GET" ? undefined : JSON.stringify(body),
    });
    if (upstream.status === 204) return new Response(null, { status: 204, headers: cors });
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("[api-proxy] грешка:", e);
    return reply(500, { error: "Server error" });
  }
});
