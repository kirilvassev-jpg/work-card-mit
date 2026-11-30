/* The familiar form records only the activities and materials entered by its user. */
(function () {
  window.WC_MANUAL_CARD = {
    prepare: function (card, materials) {
      materials.forEach(function (item) {
        if (!Number.isFinite(item.quantity) || item.quantity <= 0 || (item.unit === 'брой' && !Number.isInteger(item.quantity))) {
          throw Error('Провери количеството за „' + item.item_type + '“ — въведи положително число, а за бройки — цяло число.');
        }
      });
      return { card: card, materials: materials };
    }
  };
})();
