import { markdownToHtml } from './markdown.js';

/**
 * Convert any display title into a Webflow-valid lowercase hyphenated slug.
 */
export function slugify(input) {
  return String(input ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Apply an ordered list of no-code column transform rules to a raw cell value.
 * Supported rule types:
 *  - trim
 *  - lowercase
 *  - uppercase
 *  - prefix ({ value })
 *  - suffix ({ value })
 *  - findReplace ({ find, replace })
 *  - defaultFallback ({ value })
 *  - splitDelimiter ({ delimiter })
 *  - markdownToHtml
 */
export function applyColumnTransforms(rawValue, rules = []) {
  let val = String(rawValue ?? '');
  if (!Array.isArray(rules) || rules.length === 0) return val;

  for (const rule of rules) {
    if (!rule || !rule.type) continue;
    switch (rule.type) {
      case 'trim':
        val = val.trim();
        break;
      case 'lowercase':
        val = val.toLowerCase();
        break;
      case 'uppercase':
        val = val.toUpperCase();
        break;
      case 'prefix':
        if (val.trim() !== '' && rule.value) {
          val = `${rule.value}${val}`;
        }
        break;
      case 'suffix':
        if (val.trim() !== '' && rule.value) {
          val = `${val}${rule.value}`;
        }
        break;
      case 'findReplace':
        if (rule.find) {
          val = val.replaceAll(String(rule.find), String(rule.replace ?? ''));
        }
        break;
      case 'defaultFallback':
        if (val.trim() === '' && rule.value !== undefined) {
          val = String(rule.value);
        }
        break;
      case 'splitDelimiter': {
        const delim = String(rule.delimiter || '|');
        if (delim && val.includes(delim)) {
          val = val
            .split(delim)
            .map((s) => s.trim())
            .filter(Boolean)
            .join('; ');
        }
        break;
      }
      case 'markdownToHtml':
        val = markdownToHtml(val);
        break;
      default:
        break;
    }
  }
  return val;
}
