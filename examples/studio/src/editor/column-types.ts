/**
 * The column kinds a line-item table may declare.
 *
 * A table's columns are its members, so a column type is a `(primitive, control)` pair the
 * compiler's matrix pairs, not a second shape language. The set is deliberately the five kinds a
 * line-item table needs — text, number, money, date, yes/no — and it is the same set the rail's
 * column editor offers after the table exists.
 *
 * The union lives apart from the table sheet and the editor words that both name it: the words
 * module is imported by the page copy while the table sheet reads the page copy's generated names,
 * so a direct edge between the two would be a cycle.
 */
export type TableColumnType = 'text' | 'number' | 'money' | 'date' | 'boolean';
