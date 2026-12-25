/** The parts that the shape of an answer from Claude is built from. */

/** An object with exactly these properties. */
export const shape = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
/** A list, of plain texts when nothing else is said. */
export const list = (most, items = { type: 'string' }, least = 0) => ({ type: 'array', ...(least > 0 && { minItems: least }), maxItems: most, items });
