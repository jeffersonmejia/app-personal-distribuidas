const LEGACY_BOM_HEADERS = new Set([
  '\uFEFFfeat(client): refine sidebar, settings layout, and api setup wizard',
  '\uFEFFfeat(client): add control center island, accessibility, matte ui, and patch pyarrow/rsa',
  '\uFEFFfeat(client): add Cmd/Ctrl+K island shortcut and update shell/rules tests',
]);

module.exports = {
  extends: ['@commitlint/config-conventional'],
  ignores: [
    (commit) => commit.trim().startsWith('Created using Colab'),
    (commit) => LEGACY_BOM_HEADERS.has(commit.split(/\r?\n/, 1)[0]),
  ],
  rules: {
    'type-enum': [
      2,
      'always',
      [
        'build',
        'chore',
        'ci',
        'docs',
        'feat',
        'fix',
        'perf',
        'refactor',
        'revert',
        'security',
        'style',
        'test',
      ],
    ],
    'header-max-length': [2, 'always', 120],
  },
};
