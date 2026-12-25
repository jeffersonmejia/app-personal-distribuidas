module.exports = {
  extends: ['@commitlint/config-conventional'],
  ignores: [(commit) => commit.trim().startsWith('Created using Colab')],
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
