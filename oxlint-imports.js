// Oxlint's no-restricted-imports skips template literals and inline import types.
const invalidPath = /^\.\.?(?:\/|$)|^#(?:\/|.*\/\/)/u

const create = (context) => {
  const check = ({ source, expression }) => {
    const specifier = source ?? expression
    const path =
      specifier?.type === 'TemplateLiteral'
        ? specifier.quasis[0].value.cooked
        : specifier?.value
    if (path && invalidPath.test(path)) {
      context.report({
        node: specifier,
        message: 'Use the # path from src, for example #domain/plan.ts.',
      })
    }
  }
  return {
    ImportDeclaration: check,
    ExportNamedDeclaration: check,
    ExportAllDeclaration: check,
    ImportExpression: check,
    TSImportType: check,
    TSExternalModuleReference: check,
  }
}

export default {
  meta: { name: 'river' },
  rules: { 'canonical-imports': { create } },
}
