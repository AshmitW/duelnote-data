// Parses Showdown's TypeScript data tables into Duelnote's Champions dex shard.
// Nothing fetched from upstream is ever executed: only data literals are read,
// and method bodies or code expressions inside entries are skipped.

const SKIP = Symbol('skip');

const TYPES = [
  'Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice',
  'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug',
  'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy',
];
const TYPE_SET = new Set(TYPES);
const DAMAGE_MULT = [1, 2, 0.5, 0];

/**
 * Parses the first `export const Name: Type = { ... }` object literal in a
 * Showdown TypeScript data file without executing any code.
 */
export function parseTable(src) {
  let i = 0;
  const n = src.length;

  const skipWs = () => {
    while (i < n) {
      const c = src[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
        i++;
      } else if (c === '/' && src[i + 1] === '/') {
        i += 2;
        while (i < n && src[i] !== '\n') i++;
      } else if (c === '/' && src[i + 1] === '*') {
        i += 2;
        while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
        i += 2;
      } else {
        break;
      }
    }
  };

  const parseString = () => {
    const q = src[i++];
    let out = '';
    while (i < n && src[i] !== q) {
      if (src[i] === '\\') {
        i++;
        const e = src[i++];
        if (e === 'n') out += '\n';
        else if (e === 'r') out += '\r';
        else if (e === 't') out += '\t';
        else if (e === 'u') {
          out += String.fromCharCode(parseInt(src.slice(i, i + 4), 16));
          i += 4;
        } else if (e === 'x') {
          out += String.fromCharCode(parseInt(src.slice(i, i + 2), 16));
          i += 2;
        } else {
          out += e;
        }
      } else {
        out += src[i++];
      }
    }
    i++; // closing quote
    return out;
  };

  const skipBalanced = (open, close) => {
    let depth = 0;
    while (i < n) {
      skipWs();
      const c = src[i];
      if (c === '"' || c === "'" || c === '`') {
        parseString();
      } else if (c === open) {
        depth++;
        i++;
      } else if (c === close) {
        depth--;
        i++;
        if (depth === 0) return;
      } else {
        i++;
      }
    }
  };

  const skipExpr = () => {
    let depth = 0;
    while (i < n) {
      skipWs();
      const c = src[i];
      if (c === '"' || c === "'" || c === '`') {
        parseString();
      } else if (c === '(' || c === '[' || c === '{') {
        depth++;
        i++;
      } else if (c === ')' || c === ']' || c === '}') {
        if (depth === 0) return;
        depth--;
        i++;
      } else if (c === ',' && depth === 0) {
        return;
      } else {
        i++;
      }
    }
  };

  const parseIdent = () => {
    const start = i;
    while (i < n && /[A-Za-z0-9_$]/.test(src[i])) i++;
    return src.slice(start, i);
  };

  const parseNumber = () => {
    const start = i;
    if (src[i] === '-') i++;
    while (i < n && /[0-9]/.test(src[i])) i++;
    if (src[i] === '.') {
      i++;
      while (i < n && /[0-9]/.test(src[i])) i++;
    }
    if (src[i] === 'e' || src[i] === 'E') {
      i++;
      if (src[i] === '+' || src[i] === '-') i++;
      while (i < n && /[0-9]/.test(src[i])) i++;
    }
    return Number(src.slice(start, i));
  };

  const parseArray = () => {
    i++; // '['
    const arr = [];
    while (i < n) {
      skipWs();
      if (src[i] === ']') {
        i++;
        return arr;
      }
      const val = parseValue();
      if (val !== SKIP) arr.push(val);
      skipWs();
      if (src[i] === ',') i++;
    }
    return arr;
  };

  const parseObject = () => {
    i++; // '{'
    const obj = {};
    while (i < n) {
      skipWs();
      if (src[i] === '}') {
        i++;
        return obj;
      }
      let key;
      const c = src[i];
      if (c === '"' || c === "'" || c === '`') {
        key = parseString();
      } else if (c === '[') {
        skipBalanced('[', ']');
        key = null;
      } else if (/[0-9]/.test(c)) {
        key = String(parseNumber());
      } else {
        key = parseIdent();
        if (!key) {
          i++;
          continue;
        }
      }
      skipWs();
      if (src[i] === '(') {
        // Method shorthand: onDamage(...) { ... }
        skipBalanced('(', ')');
        skipWs();
        while (i < n && src[i] !== '{') i++;
        if (src[i] === '{') skipBalanced('{', '}');
      } else if (src[i] === ':') {
        i++;
        const val = parseValue();
        if (key !== null && val !== SKIP) obj[key] = val;
      } else {
        skipExpr();
      }
      skipWs();
      if (src[i] === ',') i++;
    }
    return obj;
  };

  const parseValue = () => {
    skipWs();
    const c = src[i];
    if (c === '{') return parseObject();
    if (c === '[') return parseArray();
    if (c === '"' || c === "'" || c === '`') {
      let s = parseString();
      skipWs();
      while (src[i] === '+') {
        i++;
        skipWs();
        if (src[i] === '"' || src[i] === "'" || src[i] === '`') {
          s += parseString();
          skipWs();
        } else {
          skipExpr();
          return SKIP;
        }
      }
      if (src[i] && src[i] !== ',' && src[i] !== '}' && src[i] !== ']') {
        skipExpr();
        return SKIP;
      }
      return s;
    }
    if (c === '-' || /[0-9]/.test(c)) {
      const num = parseNumber();
      skipWs();
      if (src[i] && src[i] !== ',' && src[i] !== '}' && src[i] !== ']') {
        skipExpr();
        return SKIP;
      }
      return num;
    }
    const id = parseIdent();
    skipWs();
    if (src[i] && src[i] !== ',' && src[i] !== '}' && src[i] !== ']') {
      skipExpr();
      return SKIP;
    }
    if (id === 'true') return true;
    if (id === 'false') return false;
    if (id === 'null') return null;
    return SKIP;
  };

  // Locate `export const <Name>` and advance past its optional `: Type` to `= {`.
  const m = src.match(/export\s+const\s+[A-Za-z0-9_$]+/);
  if (!m) throw new Error('showdown: no export const found');
  i = m.index + m[0].length;
  let depth = 0;
  while (i < n) {
    skipWs();
    const c = src[i];
    if (c === '"' || c === "'" || c === '`') {
      parseString();
    } else if (c === '{' || c === '[' || c === '(' || c === '<') {
      depth++;
      i++;
    } else if (c === '}' || c === ']' || c === ')' || c === '>') {
      if (depth > 0) depth--;
      i++;
    } else if (c === '=' && depth === 0) {
      i++;
      break;
    } else {
      i++;
    }
  }
  skipWs();
  if (src[i] !== '{') throw new Error('showdown: expected object literal after =');
  return parseObject();
}

function mergeMod(base, mod) {
  const out = {};
  for (const [id, entry] of Object.entries(base)) out[id] = { ...entry };
  for (const [id, patch] of Object.entries(mod)) {
    if (patch.inherit && out[id]) {
      out[id] = { ...out[id], ...patch };
    } else {
      out[id] = { ...(out[id] ?? {}), ...patch };
    }
  }
  return out;
}

function shortDescOf(textTable, id) {
  const t = textTable[id];
  if (!t) return undefined;
  return t.champions?.shortDesc ?? t.shortDesc ?? t.champions?.desc ?? t.desc;
}

function omitEmpty(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out;
}

export function buildChampionsDex(files, learnsets) {
  const basePokedex = parseTable(files.pokedex);
  const formatsData = parseTable(files.formatsData);
  const moves = mergeMod(parseTable(files.moves), parseTable(files.championsMoves));
  const items = mergeMod(parseTable(files.items), parseTable(files.championsItems));
  const abilities = mergeMod(parseTable(files.abilities), parseTable(files.championsAbilities));
  const typechartRaw = parseTable(files.typechart);
  const movesText = parseTable(files.movesText);
  const abilitiesText = parseTable(files.abilitiesText);
  const itemsText = parseTable(files.itemsText);

  const learnsetMoves = new Set();
  for (const list of Object.values(learnsets)) {
    for (const m of list) learnsetMoves.add(m);
  }

  const toId = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

  // Species: legal in Champions (not Past/Illegal in formats-data, or present in
  // learnsets), plus battle-only forms of legal species (e.g. Palafin-Hero,
  // Morpeko-Hangry, Mimikyu-Busted) which inherit legality without a formats-data entry.
  const species = {};
  const usedAbilities = new Set();
  const recordSpecies = (id, p) => {
    for (const ab of Object.values(p.abilities ?? {})) {
      if (typeof ab === 'string') usedAbilities.add(toId(ab));
    }
    const isBattleOnly = Boolean(p.battleOnly || p.requiredItem);
    species[id] = omitEmpty({
      name: p.name,
      num: p.num,
      types: p.types,
      baseStats: p.baseStats,
      abilities: p.abilities,
      gender: p.gender,
      genderRatio: p.genderRatio,
      heightm: p.heightm,
      weightkg: p.weightkg,
      color: p.color,
      eggGroups: p.eggGroups,
      prevo: p.prevo,
      evos: p.evos,
      baseSpecies: p.baseSpecies,
      forme: p.forme,
      otherFormes: p.otherFormes,
      requiredItem: p.requiredItem,
      battleOnly: isBattleOnly || undefined,
    });
  };

  for (const [id, p] of Object.entries(basePokedex)) {
    if (!p.name || !p.baseStats || !p.types) continue;
    if (p.num <= 0) continue;
    const fd = formatsData[id];
    const inLearnsets = Object.hasOwn(learnsets, id);
    const nonstandard = fd?.isNonstandard ?? p.isNonstandard;
    const illegal = fd?.tier === 'Illegal' || (nonstandard != null && nonstandard !== 'Unobtainable');
    if (illegal && !inLearnsets) continue;
    if (!fd && !inLearnsets) continue;
    recordSpecies(id, p);
  }

  for (const [id, p] of Object.entries(basePokedex)) {
    if (species[id] || !p.battleOnly || !p.name || !p.baseStats || !p.types) continue;
    const fd = formatsData[id];
    const nonstandard = fd?.isNonstandard ?? p.isNonstandard;
    if (fd?.tier === 'Illegal' || (nonstandard != null && nonstandard !== 'Unobtainable')) continue;
    const bases = Array.isArray(p.battleOnly) ? p.battleOnly : [p.battleOnly];
    if (bases.some((b) => species[toId(b)])) recordSpecies(id, p);
  }

  // Filter otherFormes to forms actually present in Champions so the UI doesn't
  // point at illegal G-Max or Past forms.
  const legalNames = new Set(Object.values(species).map((s) => s.name));
  for (const s of Object.values(species)) {
    if (s.otherFormes) {
      const kept = s.otherFormes.filter((f) => legalNames.has(f));
      if (kept.length) s.otherFormes = kept;
      else delete s.otherFormes;
    }
  }

  // Moves: Champions-legal (isNonstandard == null) or present in a Champions
  // learnset. Champions caps base PP at 20 (mods/champions/scripts.ts).
  const outMoves = {};
  for (const [id, m] of Object.entries(moves)) {
    if (!m.name || !m.type || !m.category) continue;
    if (m.isNonstandard != null && !learnsetMoves.has(id)) continue;
    const pp = typeof m.pp === 'number' ? Math.min(m.pp, 20) : undefined;
    const flags = m.flags ? Object.keys(m.flags).filter((k) => m.flags[k]) : [];
    outMoves[id] = omitEmpty({
      name: m.name,
      type: m.type,
      category: m.category,
      basePower: m.basePower ?? 0,
      accuracy: typeof m.accuracy === 'number' ? m.accuracy : undefined,
      pp,
      priority: m.priority ?? 0,
      target: m.target,
      flags,
      shortDesc: shortDescOf(movesText, id),
    });
  }

  // Abilities: Champions-legal or referenced by a Champions species.
  const outAbilities = {};
  for (const [id, a] of Object.entries(abilities)) {
    if (!a.name || id === 'noability') continue;
    if (a.isNonstandard != null && !usedAbilities.has(id)) continue;
    outAbilities[id] = omitEmpty({
      name: a.name,
      shortDesc: shortDescOf(abilitiesText, id),
    });
  }

  // Items: Champions-legal (mods/champions/items.ts sets Mega Stones to null
  // and removes unavailable items with "Past").
  const outItems = {};
  for (const [id, it] of Object.entries(items)) {
    if (!it.name) continue;
    if (it.isNonstandard != null) continue;
    outItems[id] = omitEmpty({
      name: it.name,
      shortDesc: shortDescOf(itemsText, id),
      megaStone: it.megaStone,
      itemUser: it.itemUser,
    });
  }

  // Type chart: damageTaken[defender][attacker] = 0 | 0.5 | 1 | 2.
  const damageTaken = {};
  for (const def of TYPES) {
    const raw = typechartRaw[def.toLowerCase()]?.damageTaken ?? {};
    const row = {};
    for (const atk of TYPES) {
      const code = raw[atk] ?? 0;
      row[atk] = DAMAGE_MULT[code] ?? 1;
    }
    damageTaken[def] = row;
  }

  if (Object.keys(species).length < 150) throw new Error(`dex: only ${Object.keys(species).length} species`);
  if (Object.keys(outMoves).length < 300) throw new Error(`dex: only ${Object.keys(outMoves).length} moves`);
  if (Object.keys(outAbilities).length < 100) throw new Error(`dex: only ${Object.keys(outAbilities).length} abilities`);
  if (Object.keys(outItems).length < 80) throw new Error(`dex: only ${Object.keys(outItems).length} items`);

  return {
    species,
    moves: outMoves,
    abilities: outAbilities,
    items: outItems,
    typechart: {
      types: TYPES,
      damageTaken,
    },
  };
}
