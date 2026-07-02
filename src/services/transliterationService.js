const { transliterate } = require('transliteration');

const CODE_BLOCK_REGEX = /(```[\s\S]*?```|`[^`]*`)/g;

function transliterateText(text) {
  if (!text || typeof text !== 'string') {
    return text;
  }

  return text.split(CODE_BLOCK_REGEX).map((segment) => {
    if (!segment) {
      return '';
    }

    if (segment.startsWith('```') || segment.startsWith('`')) {
      return segment;
    }

    return transliterate(segment);
  }).join('');
}

module.exports = {
  transliterateText
};
