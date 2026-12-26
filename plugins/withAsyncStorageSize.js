// Config plugin local : porte de 6 a 50 Mo la taille maximale de la base
// d'AsyncStorage. Au-dela de la limite, SQLite refuse l'ecriture et les donnees
// du jour sont perdues sans message. 6 Mo est la valeur par defaut de la
// bibliotheque ; 50 Mo laissent une dizaine d'annees d'historique.
const { withGradleProperties } = require('@expo/config-plugins');

const KEY = 'AsyncStorage_db_size_in_MB';
const SIZE_MB = '50';

module.exports = function withAsyncStorageSize(config) {
  return withGradleProperties(config, (mod) => {
    mod.modResults = mod.modResults.filter(
      (item) => !(item.type === 'property' && item.key === KEY)
    );
    mod.modResults.push({ type: 'property', key: KEY, value: SIZE_MB });
    return mod;
  });
};
