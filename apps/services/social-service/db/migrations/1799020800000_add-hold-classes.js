/** The classes that a text check matched (#1151). A hold uses the review columns of #1085. */
const CONTENT = [
  { schema: 'connect', name: 'posts' },
  { schema: 'connect', name: 'replies' },
];

exports.up = (pgm) => {
  for (const table of CONTENT) pgm.addColumns(table, { hold_classes: { type: 'text[]' } });
};

exports.down = (pgm) => {
  for (const table of CONTENT) pgm.dropColumns(table, ['hold_classes']);
};
