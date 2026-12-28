// These names come from the trigger registries. The full Creditex registry
// exceeds D1's bind parameter limit, so quote the literals in one statement.
export function schemaTriggerQuery(definitions: readonly { readonly name: string }[]) {
  const names = definitions.map(({ name }) => `'${name.replaceAll("'", "''")}'`);
  return `SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' AND name IN (${names.join(",")})`;
}
