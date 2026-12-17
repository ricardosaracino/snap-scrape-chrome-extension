// Quote only the value so lint fixes leave template whitespace intact.
const attributeGroups = [
  'attributes',
  'inputs',
  'outputs',
  'references',
  'variables',
  'templateAttrs',
];

/** @type {import('eslint').Rule.RuleModule} */
module.exports = {
  meta: { type: 'layout', fixable: 'code', schema: [] },
  create(context) {

    const { sourceCode } = context;

    // Angular represents a two-way binding as both an input and an output.
    const reported = new Set();

    function checkAttribute({ sourceSpan, valueSpan, handlerSpan }) {

      const value = valueSpan ?? handlerSpan;

      if (!value || reported.has(value.start.offset)) {
        return;
      }

      const start = value.start.offset;

      const prefix = sourceCode.text.slice(sourceSpan.start.offset, start);

      if (!/^[^\s=]+\s*=\s*$/u.test(prefix)) {
        return;
      }

      reported.add(start);

      context.report({
        loc: {
          start: sourceCode.getLocFromIndex(start),
          end: sourceCode.getLocFromIndex(value.end.offset),
        },
        message: 'Quote the HTML attribute value.',
        fix: (fixer) => fixer.replaceTextRange([start, value.end.offset], `"${value}"`),
      });
    }

    return {
      'Element, Template, Content'(node) {

        for (const group of attributeGroups) {
          node[group]?.forEach(checkAttribute);
        }
      },
    };
  },
};
