export interface UncoveredItem {
  file: string;
  uncoveredFunctions: string[];
  uncoveredLines: number[];
  uncoveredBranches: string[];
  lineCoverage: number;
  functionCoverage: number;
  branchCoverage: number;
}

function decodeXmlAttribute(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, name: string) => {
    if (name === 'amp') return '&';
    if (name === 'lt') return '<';
    if (name === 'gt') return '>';
    if (name === 'quot') return '"';
    if (name === 'apos') return "'";
    const codePoint = name[1]?.toLowerCase() === 'x'
      ? parseInt(name.slice(2), 16)
      : parseInt(name.slice(1), 10);
    return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
      ? String.fromCodePoint(codePoint)
      : entity;
  });
}

export function parseLcov(content: string): UncoveredItem[] {
  // Accumulated per-file data (supports duplicate SF: records)
  const fileData = new Map<string, {
    uncoveredFunctions: string[];
    uncoveredLines: number[];
    totalLines: number;
    hitLines: number;
    totalFuncs: number;
    hitFuncs: number;
    // For merging: line hit counts keyed by line number
    lineHits: Map<number, number>;
    // For merging: function hit counts keyed by name
    funcHits: Map<string, number>;
    // For merging: branch taken counts keyed by line:block:branch
    branchHits: Map<string, number>;
    // Declared function names, deduped so repeated SF: records don't inflate the total
    funcNames: Set<string>;
  }>();

  let currentFile: string | null = null;

  function getOrCreate(fileName: string) {
    if (!fileData.has(fileName)) {
      fileData.set(fileName, {
        uncoveredFunctions: [],
        uncoveredLines: [],
        totalLines: 0,
        hitLines: 0,
        totalFuncs: 0,
        hitFuncs: 0,
        lineHits: new Map(),
        funcHits: new Map(),
        branchHits: new Map(),
        funcNames: new Set(),
      });
    }
    return fileData.get(fileName)!;
  }

  for (const raw of content.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      currentFile = line.slice(3);
      // Initialize entry if first time, otherwise reuse existing for merging
      getOrCreate(currentFile);
    } else if (line.startsWith('FN:') && currentFile) {
      // FN:<line>,<name>. Count each function name once so merged duplicate
      // SF: records don't double-count it and report too-low function coverage.
      const d = getOrCreate(currentFile);
      const definition = line.slice(3);
      const separator = definition.indexOf(',');
      const fnName = separator >= 0 ? definition.slice(separator + 1) : 'unknown';
      if (!d.funcNames.has(fnName)) {
        d.funcNames.add(fnName);
        d.totalFuncs++;
      }
      if (!d.funcHits.has(fnName)) {
        d.funcHits.set(fnName, 0);
      }
    } else if (line.startsWith('FNDA:') && currentFile) {
      // FNDA:<count>,<name>
      const record = line.slice(5);
      const separator = record.indexOf(',');
      const countStr = separator >= 0 ? record.slice(0, separator) : record;
      const count = parseInt(countStr ?? '0', 10);
      const fnName = separator >= 0 ? record.slice(separator + 1) : 'unknown';
      const d = getOrCreate(currentFile);
      // Merge: take max hit count for this function
      const existing = d.funcHits.get(fnName) ?? 0;
      d.funcHits.set(fnName, Math.max(existing, count));
    } else if (line.startsWith('DA:') && currentFile) {
      // DA:<line>,<count>
      const parts = line.slice(3).split(',');
      const lineNo = parseInt(parts[0] ?? '0', 10);
      const count = parseInt(parts[1] ?? '0', 10);
      const d = getOrCreate(currentFile);
      // Merge: take max hit count for this line
      if (!d.lineHits.has(lineNo)) {
        d.totalLines++;
      }
      const existing = d.lineHits.get(lineNo) ?? 0;
      d.lineHits.set(lineNo, Math.max(existing, count));
    } else if (line.startsWith('BRDA:') && currentFile) {
      // BRDA:<line>,<block>,<branch>,<taken>
      const parts = line.slice(5).split(',');
      const branchLine = parts[0];
      const branchBlock = parts[1];
      const branchIdx = parts[2];
      const taken = parts[3];
      const d = getOrCreate(currentFile);
      // Merge: take max taken count for this branch ('-' means never taken)
      const key = `${branchLine}:${branchBlock}:${branchIdx}`;
      const count = taken === '-' ? 0 : parseInt(taken ?? '0', 10);
      const existing = d.branchHits.get(key) ?? 0;
      d.branchHits.set(key, Math.max(existing, count));
    } else if (line === 'end_of_record' && currentFile) {
      currentFile = null;
    }
  }

  // Finalize any open record (handled by map accumulation; end_of_record clears currentFile)
  const files: UncoveredItem[] = [];

  for (const [fileName, d] of fileData) {
    // Rebuild uncoveredLines and hitLines from merged lineHits
    let hitLines = 0;
    const uncoveredLines: number[] = [];
    for (const [lineNo, hits] of d.lineHits) {
      if (hits > 0) hitLines++;
      else uncoveredLines.push(lineNo);
    }

    // Rebuild uncoveredFunctions and hitFuncs from declared functions
    let hitFuncs = 0;
    const uncoveredFunctions: string[] = [];
    for (const fnName of d.funcNames) {
      const hits = d.funcHits.get(fnName) ?? 0;
      if (hits > 0) hitFuncs++;
      else uncoveredFunctions.push(fnName);
    }

    // Rebuild uncoveredBranches, hitBranches and totalBranches from merged branchHits
    let hitBranches = 0;
    const uncoveredBranches: string[] = [];
    for (const [key, hits] of d.branchHits) {
      if (hits > 0) hitBranches++;
      else {
        const [branchLine, branchBlock, branchIdx] = key.split(':');
        uncoveredBranches.push(`line ${branchLine} block ${branchBlock} branch ${branchIdx}`);
      }
    }
    const totalBranches = d.branchHits.size;

    const lineCoverage = d.totalLines > 0 ? Math.round((hitLines / d.totalLines) * 100) : 100;
    const functionCoverage = d.totalFuncs > 0 ? Math.round((hitFuncs / d.totalFuncs) * 100) : 100;
    const branchCoverage = totalBranches > 0 ? Math.round((hitBranches / totalBranches) * 100) : 100;

    if (uncoveredLines.length > 0 || uncoveredFunctions.length > 0 || uncoveredBranches.length > 0) {
      files.push({
        file: fileName,
        uncoveredFunctions,
        uncoveredLines: [...new Set(uncoveredLines)].sort((a, b) => a - b),
        uncoveredBranches,
        lineCoverage,
        functionCoverage,
        branchCoverage,
      });
    }
  }

  return files;
}

export function parseIstanbul(content: string): UncoveredItem[] {
  const data = JSON.parse(content) as Record<string, {
    s: Record<string, number>;
    f: Record<string, number>;
    b: Record<string, number[]>;
    fnMap: Record<string, { name: string; loc: { start: { line: number } } }>;
    statementMap: Record<string, { start: { line: number } }>;
    branchMap: Record<string, { loc: { start: { line: number } } }>;
  }>;

  const results: UncoveredItem[] = [];

  for (const [filePath, cov] of Object.entries(data)) {
    const uncoveredFunctions: string[] = [];
    const uncoveredLines: number[] = [];
    const uncoveredBranches: string[] = [];

    const lineHits = new Map<number, boolean>();
    let totalFuncs = 0, hitFuncs = 0;
    let totalBranches = 0, hitBranches = 0;

    for (const [id, count] of Object.entries(cov.s ?? {})) {
      const map = cov.statementMap?.[id];
      if (map) {
        const line = map.start.line;
        lineHits.set(line, (lineHits.get(line) ?? false) || count > 0);
      }
    }

    const hitLines = [...lineHits.values()].filter(Boolean).length;

    for (const [line, hit] of lineHits) {
      if (!hit) uncoveredLines.push(line);
    }

    for (const [id, count] of Object.entries(cov.f ?? {})) {
      totalFuncs++;
      if (count > 0) hitFuncs++;
      else {
        const fn = cov.fnMap?.[id];
        uncoveredFunctions.push(fn?.name ?? `function_${id}`);
      }
    }

    for (const [id, counts] of Object.entries(cov.b ?? {})) {
      for (let i = 0; i < counts.length; i++) {
        totalBranches++;
        if ((counts[i] ?? 0) > 0) hitBranches++;
        else {
          const bmap = cov.branchMap?.[id];
          uncoveredBranches.push(`branch ${i} at line ${bmap?.loc?.start?.line ?? '?'}`);
        }
      }
    }

    if (uncoveredLines.length > 0 || uncoveredFunctions.length > 0 || uncoveredBranches.length > 0) {
      results.push({
        file: filePath,
        uncoveredFunctions,
        uncoveredLines: [...new Set(uncoveredLines)].sort((a, b) => a - b),
        uncoveredBranches,
        lineCoverage: lineHits.size > 0 ? Math.round((hitLines / lineHits.size) * 100) : 100,
        functionCoverage: totalFuncs > 0 ? Math.round((hitFuncs / totalFuncs) * 100) : 100,
        branchCoverage: totalBranches > 0 ? Math.round((hitBranches / totalBranches) * 100) : 100,
      });
    }
  }
  return results;
}

// Match complete XML attribute names and consume quoted values atomically.
function readXmlAttribute(attributes: string, name: string): string | undefined {
  const attributeRe = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const match of attributes.matchAll(attributeRe)) {
    if (match[1] === name) return match[2] ?? match[3];
  }
  return undefined;
}

export function parseCobertura(content: string): UncoveredItem[] {
  type CoberturaFile = {
    uncoveredFunctions: string[];
    uncoveredBranches: string[];
    totalFunctions: number;
    coveredFunctions: number;
    lineHits: Map<number, number>;
    totalBranches: number;
    hitBranches: number;
  };
  const files = new Map<string, CoberturaFile>();
  // Tags inside XML comments are documentation, not coverage records.
  content = content.replace(/<!--[\s\S]*?-->/g, '');

  // Extract each <class> block
  const classRe = /<class\b(?:"[^"]*"|'[^']*'|[^'">])*?\sfilename\s*=\s*(?:"([^"]+)"|'([^']+)')(?:"[^"]*"|'[^']*'|[^'">])*>([\s\S]*?)<\/class>/g;
  let classMatch: RegExpExecArray | null;

  while ((classMatch = classRe.exec(content)) !== null) {
    const fileName = decodeXmlAttribute(classMatch[1] ?? classMatch[2] ?? '');
    const classBody = classMatch[3] ?? '';

    const uncoveredFunctions: string[] = [];
    const uncoveredBranches: string[] = [];

    // Compute actual function coverage from method data
    let totalFunctions = 0;
    let coveredFunctions = 0;

    // Parse methods
    const methodRe = /<method\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/method>/g;
    let methodMatch: RegExpExecArray | null;
    while ((methodMatch = methodRe.exec(classBody)) !== null) {
      const name = readXmlAttribute(methodMatch[1] ?? '', 'name');
      if (!name) continue;
      const methodName = decodeXmlAttribute(name);
      const methodBody = methodMatch[2] ?? '';
      totalFunctions++;
      const lineRe = /<line\b((?:"[^"]*"|'[^']*'|[^'">])*)(?:\/>|>\s*<\/line>)/g;
      let anyHit = false;
      let lm: RegExpExecArray | null;
      while ((lm = lineRe.exec(methodBody)) !== null) {
        const hits = readXmlAttribute(lm[1] ?? '', 'hits');
        if (hits !== undefined && /^\d+$/.test(hits) && parseInt(hits, 10) > 0) { anyHit = true; break; }
      }
      if (anyHit) {
        coveredFunctions++;
      } else {
        uncoveredFunctions.push(methodName);
      }
    }

    // Parse lines from class-level lines block, excluding method bodies
    const linesBody = classBody.replace(/<methods[\s\S]*?<\/methods>/g, '');
    const lineRe2 = /<line\b((?:"[^"]*"|'[^']*'|[^'">])*)(?:\/>|>\s*<\/line>)/g;
    let lm2: RegExpExecArray | null;
    const lineHits = new Map<number, number>();
    while ((lm2 = lineRe2.exec(linesBody)) !== null) {
      const attributes = lm2[1] ?? '';
      const numberValue = readXmlAttribute(attributes, 'number');
      const hitsValue = readXmlAttribute(attributes, 'hits');
      if (numberValue === undefined || hitsValue === undefined || !/^\d+$/.test(numberValue) || !/^\d+$/.test(hitsValue)) continue;
      const lineNumber = parseInt(numberValue, 10);
      const hits = parseInt(hitsValue, 10);
      lineHits.set(lineNumber, Math.max(lineHits.get(lineNumber) ?? 0, hits));
    }
    const uncoveredLines: number[] = [];
    let hitLines = 0;
    for (const [lineNumber, hits] of lineHits) {
      if (hits > 0) hitLines++;
      else uncoveredLines.push(lineNumber);
    }

    // Parse branches via condition-coverage attribute
    const branchLineRe = /<line\b((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
    let cm: RegExpExecArray | null;
    let totalBranches = 0, hitBranches = 0;
    while ((cm = branchLineRe.exec(linesBody)) !== null) {
      const coverage = readXmlAttribute(cm[1] ?? '', 'condition-coverage');
      const counts = /^(\d+)%\s*\((\d+)\/(\d+)\)$/.exec(coverage ?? '');
      if (!counts) continue;
      const hit = parseInt(counts[2] ?? '0', 10);
      const total = parseInt(counts[3] ?? '0', 10);
      hitBranches += hit;
      totalBranches += total;
      if (hit < total) {
        uncoveredBranches.push(`${total - hit} branch(es) uncovered`);
      }
    }

    const file: CoberturaFile = files.get(fileName) ?? {
      uncoveredFunctions: [],
      uncoveredBranches: [],
      totalFunctions: 0,
      coveredFunctions: 0,
      lineHits: new Map<number, number>(),
      totalBranches: 0,
      hitBranches: 0,
    };
    file.uncoveredFunctions.push(...uncoveredFunctions);
    file.uncoveredBranches.push(...uncoveredBranches);
    file.totalFunctions += totalFunctions;
    file.coveredFunctions += coveredFunctions;
    for (const [lineNumber, hits] of lineHits) {
      file.lineHits.set(lineNumber, Math.max(file.lineHits.get(lineNumber) ?? 0, hits));
    }
    file.totalBranches += totalBranches;
    file.hitBranches += hitBranches;
    files.set(fileName, file);
  }

  return [...files.entries()]
    .map(([file, data]) => {
      const uncoveredLines = [...data.lineHits.entries()]
        .filter(([, hits]) => hits === 0)
        .map(([lineNumber]) => lineNumber)
        .sort((a, b) => a - b);
      const totalLines = data.lineHits.size;
      const hitLines = [...data.lineHits.values()].filter((hits) => hits > 0).length;
      return {
        file,
        uncoveredFunctions: data.uncoveredFunctions,
        uncoveredLines,
        uncoveredBranches: data.uncoveredBranches,
        lineCoverage: totalLines > 0 ? Math.round((hitLines / totalLines) * 100) : 100,
        functionCoverage: data.totalFunctions > 0 ? Math.round((data.coveredFunctions / data.totalFunctions) * 100) : 100,
        branchCoverage: data.totalBranches > 0 ? Math.round((data.hitBranches / data.totalBranches) * 100) : 100,
      };
    })
    .filter(item => item.uncoveredLines.length > 0 || item.uncoveredFunctions.length > 0 || item.uncoveredBranches.length > 0);
}
