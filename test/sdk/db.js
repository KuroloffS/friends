// A stand-in for the platform's schema DSL: enough to turn schema.js into real SQLite tables.
function column(type) {
  return (name) => {
    const c = { name, sql: `${name} ${type}` };
    c.primaryKey = ({ autoIncrement } = {}) => ((c.sql += ` PRIMARY KEY${autoIncrement ? ' AUTOINCREMENT' : ''}`), c);
    c.notNull = () => ((c.sql += ' NOT NULL'), c);
    c.default = (v) => ((c.sql += ` DEFAULT ${JSON.stringify(v)}`), c);
    return c;
  };
}
export const integer = column('INTEGER');
export const text = column('TEXT');
const makeIndex = (kind) => (name) => ({ on: (...cols) => (table) => `CREATE ${kind} ${name} ON ${table} (${cols.map((c) => c.name).join(', ')})` });
export const index = makeIndex('INDEX');
export const uniqueIndex = makeIndex('UNIQUE INDEX');
export const table = (name, cols, extras) => ({
  ddl: [`CREATE TABLE ${name} (${Object.values(cols).map((c) => c.sql).join(', ')})`, ...Object.values(extras?.(cols) ?? {}).map((f) => f(name))],
});
