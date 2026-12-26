const path = require('path');

const { resolveBabelOptions } = require('jest-expo/src/resolveBabelOptions');

// Les worktrees Claude vivent sous .claude/worktrees/ : sans cette exclusion,
// jest lancé depuis la racine compte aussi leurs suites (1327 « tests » le
// 2026-10-18 pour 668 réels). Le motif est calculé depuis le dossier du projet :
// - '/.claude/' en ligne de commande exclurait TOUT quand jest tourne DANS un
//   worktree (son chemin contient .claude), et Git Bash le convertit en chemin
//   Windows ;
// - '<rootDir>/.claude/' laisse un « \. » non échappé sous Windows (le `.` du
//   chemin précédé du séparateur devient « point littéral ») et ne filtre rien.
const claudeDirPattern =
  path
    .join(__dirname, '.claude')
    .replace(/[.*+?^${}()|[\]\\/]/g, (c) => (c === '\\' || c === '/' ? '[\\\\/]' : `\\${c}`)) +
  '[\\\\/]';

// Le React Compiler est actif dans l'app (app.json, experiments.reactCompiler)
// mais jest-expo ne le demande pas : la suite testait un code différent de celui
// livré. Trois défauts publiés sont passés à travers (AppDialog, widget, écran
// Nutrition figé). `supportsReactCompiler` est le drapeau que Metro transmet
// lui-même : même extension Babel et mêmes options qu'en production.
const reactCompiler = require('./app.json').expo.experiments?.reactCompiler === true;
const babelOptions = resolveBabelOptions(__dirname);
const compiledBabelOptions = {
  ...babelOptions,
  caller: { ...babelOptions.caller, supportsReactCompiler: reactCompiler },
};

// Fuseau fixe, en avance sur UTC : les defauts de « jour UTC au lieu du jour
// local » (pesee de 0 h 30 rangee la veille) sont invisibles sur une machine en
// UTC. Lu ici, avant la creation des processus de test, qui en heritent.
process.env.TZ = 'Europe/Paris';

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  testPathIgnorePatterns: ['/node_modules/', claudeDirPattern],
  transform: {
    // Metro ne compile jamais les tests : une fabrique jest.mock compilée
    // référence `_c`, hors de sa portée, et la suite ne démarre pas.
    '[\\\\/]__(tests|mocks)__[\\\\/].*\\.[jt]sx?$': ['babel-jest', babelOptions],
    '\\.[jt]sx?$': ['babel-jest', compiledBabelOptions],
  },
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|expo(nent)?(-.*)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-native-.*|@sentry/react-native|native-base|react-native-svg|react-native-gifted-charts|expo-modules-core|expo-font|@expo/vector-icons|standard-navigation|react-navigation|@react-navigation)/)',
  ],
  moduleNameMapper: {
    'react-native-gifted-charts': '<rootDir>/__mocks__/react-native-gifted-charts.js',
    '^expo-font$': '<rootDir>/__mocks__/expo-font.js',
    '^expo-haptics$': '<rootDir>/__mocks__/expo-haptics.js',
    '^react-native-android-widget$': '<rootDir>/__mocks__/react-native-android-widget.js',
  },
};
