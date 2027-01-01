/* Регистрация на общото устройство (механици).
 * Добавя пропуска към заявките за api-proxy. Ако сървърът поиска устройство (401 device_required),
 * показва екран за код и след успешна регистрация повтаря същата заявка.
 */
(function (root) {
  const KEY='wc_device_token',NAME='wc_device_name',PATH='/functions/v1/api-proxy';
  const original=root.fetch.bind(root);
  let asking=null;
  const get=key=>{try{return localStorage.getItem(key);}catch(error){return null;}};
  const isProxy=url=>{try{return new URL(typeof url==='string'?url:url.url||url.href,location.href).pathname===PATH;}catch(error){return false;}};
  function send(url,options,token){
    const headers=new Headers((options||{}).headers||{});
    if(token)headers.set('x-device-token',token);
    return original(url,Object.assign({},options,{headers:headers}));
  }
  function el(tag,css,text){const node=document.createElement(tag);if(css)node.style.cssText=css;if(text)node.textContent=text;return node;}
  function ask(url){
    if(asking)return asking;
    asking=new Promise(resolve=>{
      const field='display:block;width:100%;box-sizing:border-box;padding:12px;margin:4px 0 12px;border:1.5px solid #94a3b8;border-radius:10px;font-size:16px;background:#fff;color:#1a2332;';
      const wrap=el('div','position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,.65);display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto;');
      wrap.setAttribute('role','dialog');wrap.setAttribute('aria-modal','true');wrap.setAttribute('aria-label','Регистрация на устройството');
      const form=el('form','background:#fff;color:#1a2332;border-radius:16px;padding:24px;width:100%;max-width:360px;box-sizing:border-box;font-family:system-ui,sans-serif;');
      const nameLabel=el('label','font-size:13px;font-weight:600;','Име на устройството'),name=el('input',field);
      name.id='wcDeviceName';nameLabel.htmlFor=name.id;name.value=get(NAME)||'Сервизен телефон';name.autocomplete='off';name.maxLength=100;
      const codeLabel=el('label','font-size:13px;font-weight:600;','8-цифрен код'),code=el('input',field+'letter-spacing:4px;');
      code.id='wcDeviceCode';codeLabel.htmlFor=code.id;code.type='password';code.inputMode='numeric';code.maxLength=8;code.autocomplete='off';
      const message=el('p','color:#b91c1c;font-size:14px;margin:0 0 12px;min-height:18px;');message.setAttribute('role','alert');
      const ok=el('button','display:block;width:100%;padding:13px;border:0;border-radius:10px;background:#1a3a8f;color:#fff;font-size:15px;font-weight:700;','Регистрирай устройството');ok.type='submit';
      const cancel=el('button','display:block;width:100%;padding:11px;margin-top:8px;border:0;background:transparent;color:#475569;font-size:14px;','Отказ');cancel.type='button';
      form.append(el('h2','font-size:19px;margin:0 0 6px;','Регистрация на устройството'),el('p','font-size:14px;color:#475569;margin:0 0 16px;','Въвежда се веднъж на 90 дни. Кода го има ръководителят.'),nameLabel,name,codeLabel,code,message,ok,cancel);
      wrap.append(form);document.body.append(wrap);code.focus();
      const abort=new AbortController();let closed=false;
      const close=value=>{if(closed)return;closed=true;abort.abort();wrap.remove();asking=null;resolve(value);};
      cancel.onclick=()=>{close(false);if(!/login\.html$/.test(location.pathname)){sessionStorage.removeItem('workcard_auth');sessionStorage.removeItem('workcard_role');location.href='login.html';}};
      form.onsubmit=async event=>{
        event.preventDefault();message.textContent='';
        if(!name.value.trim()){message.textContent='Въведи име на устройството.';return;}
        if(!/^\d{8}$/.test(code.value)){message.textContent='Кодът е 8 цифри.';return;}
        ok.disabled=true;
        try{
          const response=await original(url,{method:'POST',signal:abort.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'register-device',name:name.value.trim(),code:code.value})});
          const data=await response.json().catch(()=>({}));
          if(closed)return; // Отказано е, докато чакахме отговор: пропускът не се записва.
          if(response.ok&&data.token){localStorage.setItem(KEY,data.token);localStorage.setItem(NAME,data.name);close(true);return;}
          message.textContent=response.status===423?'Твърде много грешни опити. Опитай след 15 минути.':response.status===401?'Грешно име или код.':'Регистрацията не успя ('+response.status+'). Обади се на ръководителя.';
        }catch(error){if(closed)return;message.textContent='Няма връзка. Опитай отново.';}
        code.value='';ok.disabled=false;code.focus();
      };
    });
    return asking;
  }
  root.fetch=async function(url,options){
    if(!isProxy(url))return original(url,options);
    for(let attempt=0;;attempt++){
      const token=get(KEY),response=await send(url,options,token);
      if(response.status!==401||attempt===2)return response;
      const data=await response.clone().json().catch(()=>({}));
      if(data.error!=='device_required')return response;
      // Ако междувременно устройството е регистрирано от друга заявка, само повтаряме с новия пропуск.
      const current=get(KEY);
      if((!current||current===token)&&!await ask(url))return response;
    }
  };
})(globalThis);
