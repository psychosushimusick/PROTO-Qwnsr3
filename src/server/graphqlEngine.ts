export type ResolverFn<TCtx = unknown> = (
  parent: unknown,
  args: Record<string, unknown>,
  ctx: TCtx,
  info: { fieldName: string; path: string[]; selectionSet?: SelectionNode[] },
) => unknown | Promise<unknown>;

export interface SchemaFieldMeta {
  name: string;
  description?: string;
  type: string;
  args?: Array<{ name: string; type: string; description?: string }>;
}

export interface SchemaTypeMeta {
  name: string;
  kind: 'OBJECT' | 'INPUT_OBJECT' | 'SCALAR' | 'ENUM';
  description?: string;
  fields?: SchemaFieldMeta[];
}

export interface ExecutableSchema<TCtx = unknown> {
  query: Record<string, ResolverFn<TCtx>>;
  mutation: Record<string, ResolverFn<TCtx>>;
  types?: Record<string, Record<string, ResolverFn<TCtx>>>;
  meta: SchemaTypeMeta[];
}

export interface GraphQLRequest {
  query: string;
  variables?: Record<string, unknown>;
  operationName?: string | null;
}

export interface GraphQLResponse {
  data?: Record<string, unknown> | null;
  errors?: Array<{ message: string; path?: string[] }>;
  extensions?: { elapsedMs: number; cachedAst: boolean };
}

type TokenKind = 'NAME' | 'INT' | 'FLOAT' | 'STRING' | 'PUNCT' | 'EOF';
interface Token { kind: TokenKind; value: string; pos: number; }

type ValueNode =
  | { kind: 'Variable'; name: string }
  | { kind: 'Int'; value: number }
  | { kind: 'Float'; value: number }
  | { kind: 'String'; value: string }
  | { kind: 'Boolean'; value: boolean }
  | { kind: 'Null' }
  | { kind: 'Enum'; value: string }
  | { kind: 'List'; values: ValueNode[] }
  | { kind: 'Object'; fields: Array<{ name: string; value: ValueNode }> };

interface DirectiveNode { name: string; args: Record<string, ValueNode>; }

export type SelectionNode =
  | { kind: 'Field'; alias?: string; name: string; args: Record<string, ValueNode>; directives: DirectiveNode[]; selectionSet?: SelectionNode[] }
  | { kind: 'FragmentSpread'; name: string; directives: DirectiveNode[] }
  | { kind: 'InlineFragment'; typeCondition?: string; directives: DirectiveNode[]; selectionSet: SelectionNode[] };

interface OperationDef {
  operation: 'query' | 'mutation';
  name?: string;
  variableDefaults: Record<string, ValueNode>;
  selectionSet: SelectionNode[];
}

interface FragmentDef {
  name: string;
  typeCondition: string;
  selectionSet: SelectionNode[];
}

interface DocumentAst {
  operations: OperationDef[];
  fragments: Map<string, FragmentDef>;
}

const AST_CACHE_MAX = 256;
const astCache = new Map<string, DocumentAst>();

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const len = source.length;
  let i = 0;
  while (i < len) {
    const ch = source.charCodeAt(i);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 44 || ch === 0xfeff) { i++; continue; }
    if (ch === 35) { while (i < len && source.charCodeAt(i) !== 10 && source.charCodeAt(i) !== 13) i++; continue; }
    if (ch === 46 && source.charCodeAt(i + 1) === 46 && source.charCodeAt(i + 2) === 46) {
      tokens.push({ kind: 'PUNCT', value: '...', pos: i });
      i += 3;
      continue;
    }
    const c = source[i];
    if ('!$():=@[]{|}'.includes(c)) { tokens.push({ kind: 'PUNCT', value: c, pos: i }); i++; continue; }
    if (ch === 34) {
      const start = i++;
      let val = '';
      while (i < len && source.charCodeAt(i) !== 34) {
        if (source.charCodeAt(i) === 92) {
          i++;
          const esc = source[i++];
          if (esc === 'n') val += '\n';
          else if (esc === 'r') val += '\r';
          else if (esc === 't') val += '\t';
          else val += esc;
        } else {
          val += source[i++];
        }
      }
      if (i >= len) throw new Error(`Unterminated string at ${start}`);
      i++;
      tokens.push({ kind: 'STRING', value: val, pos: start });
      continue;
    }
    if ((ch >= 48 && ch <= 57) || ch === 45) {
      const start = i;
      let isFloat = false;
      if (ch === 45) i++;
      while (i < len && source.charCodeAt(i) >= 48 && source.charCodeAt(i) <= 57) i++;
      if (i < len && source.charCodeAt(i) === 46) {
        isFloat = true;
        i++;
        while (i < len && source.charCodeAt(i) >= 48 && source.charCodeAt(i) <= 57) i++;
      }
      tokens.push({ kind: isFloat ? 'FLOAT' : 'INT', value: source.slice(start, i), pos: start });
      continue;
    }
    if ((ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95) {
      const start = i++;
      while (i < len) {
        const cc = source.charCodeAt(i);
        if ((cc >= 65 && cc <= 90) || (cc >= 97 && cc <= 122) || (cc >= 48 && cc <= 57) || cc === 95) i++;
        else break;
      }
      tokens.push({ kind: 'NAME', value: source.slice(start, i), pos: start });
      continue;
    }
    throw new Error(`Unexpected character "${c}" at position ${i}`);
  }
  tokens.push({ kind: 'EOF', value: '', pos: len });
  return tokens;
}

class Parser {
  private tokens: Token[];
  private pos = 0;
  constructor(tokens: Token[]) { this.tokens = tokens; }
  private peek(): Token { return this.tokens[this.pos]; }
  private next(): Token { return this.tokens[this.pos++]; }
  private expectPunct(v: string): void {
    const t = this.next();
    if (t.kind !== 'PUNCT' || t.value !== v) throw new Error(`Expected "${v}" at ${t.pos}`);
  }
  private expectName(): string {
    const t = this.next();
    if (t.kind !== 'NAME') throw new Error(`Expected name at ${t.pos}`);
    return t.value;
  }
  private skipTypeRef(): void {
    if (this.peek().value === '[') { this.next(); this.skipTypeRef(); this.expectPunct(']'); }
    else this.expectName();
    if (this.peek().value === '!') this.next();
  }
  private parseValue(): ValueNode {
    const t = this.peek();
    if (t.kind === 'PUNCT' && t.value === '$') { this.next(); return { kind: 'Variable', name: this.expectName() }; }
    if (t.kind === 'INT') { this.next(); return { kind: 'Int', value: Number.parseInt(t.value, 10) }; }
    if (t.kind === 'FLOAT') { this.next(); return { kind: 'Float', value: Number.parseFloat(t.value) }; }
    if (t.kind === 'STRING') { this.next(); return { kind: 'String', value: t.value }; }
    if (t.kind === 'NAME') {
      this.next();
      if (t.value === 'true') return { kind: 'Boolean', value: true };
      if (t.value === 'false') return { kind: 'Boolean', value: false };
      if (t.value === 'null') return { kind: 'Null' };
      return { kind: 'Enum', value: t.value };
    }
    if (t.kind === 'PUNCT' && t.value === '[') {
      this.next();
      const values: ValueNode[] = [];
      while (this.peek().value !== ']') values.push(this.parseValue());
      this.expectPunct(']');
      return { kind: 'List', values };
    }
    if (t.kind === 'PUNCT' && t.value === '{') {
      this.next();
      const fields: Array<{ name: string; value: ValueNode }> = [];
      while (this.peek().value !== '}') {
        const name = this.expectName();
        this.expectPunct(':');
        fields.push({ name, value: this.parseValue() });
      }
      this.expectPunct('}');
      return { kind: 'Object', fields };
    }
    throw new Error(`Unexpected value token "${t.value || t.kind}" at ${t.pos}`);
  }
  private parseArguments(): Record<string, ValueNode> {
    const args: Record<string, ValueNode> = {};
    if (this.peek().value !== '(') return args;
    this.next();
    while (this.peek().value !== ')') {
      const name = this.expectName();
      this.expectPunct(':');
      args[name] = this.parseValue();
    }
    this.expectPunct(')');
    return args;
  }
  private parseDirectives(): DirectiveNode[] {
    const dirs: DirectiveNode[] = [];
    while (this.peek().value === '@') {
      this.next();
      dirs.push({ name: this.expectName(), args: this.parseArguments() });
    }
    return dirs;
  }
  private parseSelectionSet(): SelectionNode[] {
    this.expectPunct('{');
    const selections: SelectionNode[] = [];
    while (this.peek().value !== '}') {
      if (this.peek().value === '...') {
        this.next();
        if (this.peek().kind === 'NAME' && this.peek().value !== 'on') {
          selections.push({ kind: 'FragmentSpread', name: this.expectName(), directives: this.parseDirectives() });
        } else {
          let typeCondition: string | undefined;
          if (this.peek().kind === 'NAME' && this.peek().value === 'on') { this.next(); typeCondition = this.expectName(); }
          selections.push({ kind: 'InlineFragment', typeCondition, directives: this.parseDirectives(), selectionSet: this.parseSelectionSet() });
        }
      } else {
        const first = this.expectName();
        let alias: string | undefined;
        let name = first;
        if (this.peek().value === ':') { this.next(); alias = first; name = this.expectName(); }
        const args = this.parseArguments();
        const directives = this.parseDirectives();
        const selectionSet = this.peek().value === '{' ? this.parseSelectionSet() : undefined;
        selections.push({ kind: 'Field', alias, name, args, directives, selectionSet });
      }
    }
    this.expectPunct('}');
    return selections;
  }
  public parseDocument(): DocumentAst {
    const operations: OperationDef[] = [];
    const fragments = new Map<string, FragmentDef>();
    while (this.peek().kind !== 'EOF') {
      const t = this.peek();
      if (t.value === '{') {
        operations.push({ operation: 'query', variableDefaults: {}, selectionSet: this.parseSelectionSet() });
      } else if (t.kind === 'NAME' && (t.value === 'query' || t.value === 'mutation')) {
        const op = this.next().value as 'query' | 'mutation';
        const name = this.peek().kind === 'NAME' ? this.next().value : undefined;
        const variableDefaults: Record<string, ValueNode> = {};
        if (this.peek().value === '(') {
          this.next();
          while (this.peek().value !== ')') {
            this.expectPunct('$');
            const varName = this.expectName();
            this.expectPunct(':');
            this.skipTypeRef();
            if (this.peek().value === '=') { this.next(); variableDefaults[varName] = this.parseValue(); }
          }
          this.expectPunct(')');
        }
        this.parseDirectives();
        operations.push({ operation: op, name, variableDefaults, selectionSet: this.parseSelectionSet() });
      } else if (t.kind === 'NAME' && t.value === 'fragment') {
        this.next();
        const name = this.expectName();
        if (this.expectName() !== 'on') throw new Error(`Expected "on" in fragment ${name}`);
        const typeCondition = this.expectName();
        this.parseDirectives();
        fragments.set(name, { name, typeCondition, selectionSet: this.parseSelectionSet() });
      } else {
        throw new Error(`Unexpected token "${t.value || t.kind}" at ${t.pos}`);
      }
    }
    return { operations, fragments };
  }
}

export function parseGraphQL(query: string): { ast: DocumentAst; cached: boolean } {
  const existing = astCache.get(query);
  if (existing) { astCache.delete(query); astCache.set(query, existing); return { ast: existing, cached: true }; }
  const ast = new Parser(tokenize(query)).parseDocument();
  if (astCache.size >= AST_CACHE_MAX) {
    const oldest = astCache.keys().next().value;
    if (oldest !== undefined) astCache.delete(oldest);
  }
  astCache.set(query, ast);
  return { ast, cached: false };
}

function evalValue(node: ValueNode, vars: Record<string, unknown>): unknown {
  switch (node.kind) {
    case 'Variable': return vars[node.name];
    case 'Int': case 'Float': case 'String': case 'Boolean': case 'Enum': return node.value;
    case 'Null': return null;
    case 'List': return node.values.map((v) => evalValue(v, vars));
    case 'Object': {
      const obj: Record<string, unknown> = {};
      for (const f of node.fields) obj[f.name] = evalValue(f.value, vars);
      return obj;
    }
  }
}

function evalArgs(args: Record<string, ValueNode>, vars: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) { const val = evalValue(v, vars); if (val !== undefined) out[k] = val; }
  return out;
}

function shouldInclude(directives: DirectiveNode[], vars: Record<string, unknown>): boolean {
  for (const d of directives) {
    if (d.name === 'skip' && d.args.if && Boolean(evalValue(d.args.if, vars))) return false;
    if (d.name === 'include' && d.args.if && !Boolean(evalValue(d.args.if, vars))) return false;
  }
  return true;
}

function collectFields(
  selections: SelectionNode[],
  fragments: Map<string, FragmentDef>,
  vars: Record<string, unknown>,
  out: Array<Extract<SelectionNode, { kind: 'Field' }>> = [],
): Array<Extract<SelectionNode, { kind: 'Field' }>> {
  for (const sel of selections) {
    if (!shouldInclude(sel.directives, vars)) continue;
    if (sel.kind === 'Field') out.push(sel);
    else if (sel.kind === 'FragmentSpread') { const frag = fragments.get(sel.name); if (frag) collectFields(frag.selectionSet, fragments, vars, out); }
    else if (sel.kind === 'InlineFragment') collectFields(sel.selectionSet, fragments, vars, out);
  }
  return out;
}

function buildIntrospectionSchema(meta: SchemaTypeMeta[]) {
  const wrapType = (t: string): Record<string, unknown> => {
    if (t.endsWith('!')) return { kind: 'NON_NULL', name: null, ofType: wrapType(t.slice(0, -1)) };
    if (t.startsWith('[') && t.endsWith(']')) return { kind: 'LIST', name: null, ofType: wrapType(t.slice(1, -1)) };
    return { kind: 'SCALAR', name: t, ofType: null };
  };
  return {
    queryType: { name: 'Query' },
    mutationType: { name: 'Mutation' },
    subscriptionType: null,
    types: meta.map((m) => ({
      kind: m.kind,
      name: m.name,
      description: m.description ?? null,
      fields: (m.fields ?? []).map((f) => ({
        name: f.name,
        description: f.description ?? null,
        args: (f.args ?? []).map((a) => ({ name: a.name, description: a.description ?? null, type: wrapType(a.type), defaultValue: null })),
        type: wrapType(f.type),
        isDeprecated: false,
        deprecationReason: null,
      })),
    })),
  };
}

async function resolveValue<TCtx>(
  value: unknown,
  selectionSet: SelectionNode[] | undefined,
  fragments: Map<string, FragmentDef>,
  vars: Record<string, unknown>,
  schema: ExecutableSchema<TCtx>,
  ctx: TCtx,
  path: string[],
  errors: Array<{ message: string; path?: string[] }>,
): Promise<unknown> {
  if (value === null || value === undefined || !selectionSet) return value ?? null;
  if (Array.isArray(value)) {
    return Promise.all(value.map((item, idx) => resolveValue(item, selectionSet, fragments, vars, schema, ctx, [...path, String(idx)], errors)));
  }
  if (typeof value !== 'object') return value;
  const fields = collectFields(selectionSet, fragments, vars);
  const record = value as Record<string, unknown>;
  const typeName = typeof record.__typename === 'string' ? record.__typename : undefined;
  const typeResolvers = typeName && schema.types ? schema.types[typeName] : undefined;
  const result: Record<string, unknown> = {};
  await Promise.all(
    fields.map(async (field) => {
      const key = field.alias ?? field.name;
      if (field.name === '__typename') { result[key] = typeName ?? 'Object'; return; }
      const fieldPath = [...path, key];
      try {
        const custom = typeResolvers?.[field.name];
        const raw = custom
          ? await custom(value, evalArgs(field.args, vars), ctx, { fieldName: field.name, path: fieldPath, selectionSet: field.selectionSet })
          : record[field.name];
        result[key] = await resolveValue(raw, field.selectionSet, fragments, vars, schema, ctx, fieldPath, errors);
      } catch (err) {
        errors.push({ message: err instanceof Error ? err.message : String(err), path: fieldPath });
        result[key] = null;
      }
    }),
  );
  return result;
}

export async function executeGraphQL<TCtx>(
  schema: ExecutableSchema<TCtx>,
  request: GraphQLRequest,
  ctx: TCtx,
): Promise<GraphQLResponse> {
  const t0 = performance.now();
  if (!request || typeof request.query !== 'string' || !request.query.trim()) {
    return { errors: [{ message: 'GraphQL query string is required' }], extensions: { elapsedMs: 0, cachedAst: false } };
  }
  let parsed: { ast: DocumentAst; cached: boolean };
  try { parsed = parseGraphQL(request.query); }
  catch (err) {
    return { errors: [{ message: err instanceof Error ? err.message : String(err) }], extensions: { elapsedMs: Math.round((performance.now() - t0) * 1000) / 1000, cachedAst: false } };
  }
  const { ast, cached } = parsed;
  const op = request.operationName ? ast.operations.find((o) => o.name === request.operationName) : ast.operations[0];
  if (!op) {
    return { errors: [{ message: `Operation "${request.operationName ?? ''}" not found` }], extensions: { elapsedMs: Math.round((performance.now() - t0) * 1000) / 1000, cachedAst: cached } };
  }
  const vars: Record<string, unknown> = { ...(request.variables ?? {}) };
  for (const [k, defNode] of Object.entries(op.variableDefaults)) {
    if (vars[k] === undefined) vars[k] = evalValue(defNode, vars);
  }
  const rootResolvers = op.operation === 'mutation' ? schema.mutation : schema.query;
  const fields = collectFields(op.selectionSet, ast.fragments, vars);
  const errors: Array<{ message: string; path?: string[] }> = [];
  const data: Record<string, unknown> = {};
  const runField = async (field: Extract<SelectionNode, { kind: 'Field' }>) => {
    const key = field.alias ?? field.name;
    if (field.name === '__typename') { data[key] = op.operation === 'mutation' ? 'Mutation' : 'Query'; return; }
    if (field.name === '__schema') {
      data[key] = await resolveValue(buildIntrospectionSchema(schema.meta), field.selectionSet, ast.fragments, vars, schema, ctx, [key], errors);
      return;
    }
    if (field.name === '__type') {
      const args = evalArgs(field.args, vars);
      const found = buildIntrospectionSchema(schema.meta).types.find((t) => t.name === args.name) ?? null;
      data[key] = await resolveValue(found, field.selectionSet, ast.fragments, vars, schema, ctx, [key], errors);
      return;
    }
    const resolver = rootResolvers[field.name];
    if (!resolver) { errors.push({ message: `Unknown ${op.operation} field "${field.name}"`, path: [key] }); data[key] = null; return; }
    try {
      const resolved = await resolver(null, evalArgs(field.args, vars), ctx, { fieldName: field.name, path: [key], selectionSet: field.selectionSet });
      data[key] = await resolveValue(resolved, field.selectionSet, ast.fragments, vars, schema, ctx, [key], errors);
    } catch (err) {
      errors.push({ message: err instanceof Error ? err.message : String(err), path: [key] });
      data[key] = null;
    }
  };
  if (op.operation === 'mutation') { for (const f of fields) await runField(f); }
  else await Promise.all(fields.map(runField));
  const elapsedMs = Math.round((performance.now() - t0) * 1000) / 1000;
  return errors.length > 0 ? { data, errors, extensions: { elapsedMs, cachedAst: cached } } : { data, extensions: { elapsedMs, cachedAst: cached } };
}
