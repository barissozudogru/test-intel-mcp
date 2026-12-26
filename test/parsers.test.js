import assert from "node:assert/strict";
import test from "node:test";
import { parseLcov, parseIstanbul, parseCobertura } from "../dist/parsers.js";

test("parseLcov parses functions, lines, and branches directly", () => {
  const lcov = [
    "TN:",
    "SF:src/calc.ts",
    "FN:1,add",
    "FN:5,subtract",
    "FNDA:3,add",
    "FNDA:0,subtract",
    "DA:1,3",
    "DA:2,3",
    "DA:5,0",
    "DA:6,0",
    "BRDA:2,0,0,1",
    "BRDA:2,0,1,-",
    "end_of_record",
  ].join("\n");

  const items = parseLcov(lcov);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.file, "src/calc.ts");
  assert.deepEqual(items[0]?.uncoveredFunctions, ["subtract"]);
  assert.deepEqual(items[0]?.uncoveredLines, [5, 6]);
  assert.equal(items[0]?.uncoveredBranches.length, 1);
  assert.equal(items[0]?.lineCoverage, 50);
  assert.equal(items[0]?.functionCoverage, 50);
  assert.equal(items[0]?.branchCoverage, 50);
});

test("parseLcov merges duplicate file records without double counting functions", () => {
  const shard1 = [
    "SF:src/service.ts",
    "FN:10,start",
    "FN:20,stop",
    "FNDA:1,start",
    "FNDA:0,stop",
    "DA:10,1",
    "DA:20,0",
    "end_of_record",
  ].join("\n");

  const shard2 = [
    "SF:src/service.ts",
    "FN:10,start",
    "FN:20,stop",
    "FNDA:0,start",
    "FNDA:1,stop",
    "DA:10,0",
    "DA:20,1",
    "end_of_record",
  ].join("\n");

  const items = parseLcov(`${shard1}\n${shard2}`);
  assert.equal(items.length, 0);
});

test("parseLcov treats declared functions without FNDA records as uncovered", () => {
  const lcov = [
    "SF:src/calc.ts",
    "FN:1,uncoveredFunc",
    "DA:1,1",
    "end_of_record",
  ].join("\n");

  const items = parseLcov(lcov);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.file, "src/calc.ts");
  assert.deepEqual(items[0]?.uncoveredFunctions, ["uncoveredFunc"]);
  assert.equal(items[0]?.functionCoverage, 0);
  assert.equal(items[0]?.lineCoverage, 100);

  const mixed = [
    "SF:src/mixed.ts",
    "FN:1,covered",
    "FN:10,notHit",
    "FNDA:4,covered",
    "DA:1,1",
    "DA:10,1",
    "end_of_record",
  ].join("\n");

  const mixedItems = parseLcov(mixed);
  assert.equal(mixedItems.length, 1);
  assert.equal(mixedItems[0]?.file, "src/mixed.ts");
  assert.deepEqual(mixedItems[0]?.uncoveredFunctions, ["notHit"]);
  assert.equal(mixedItems[0]?.functionCoverage, 50);
});

test("parseLcov preserves commas in function names", () => {
  const lcov = [
    "SF:src/callbacks.ts",
    "FN:1,read,write",
    "FN:2,read,write-uncovered",
    "FNDA:3,read,write",
    "FNDA:0,read,write-uncovered",
    "end_of_record",
  ].join("\n");

  const items = parseLcov(lcov);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0]?.uncoveredFunctions, ["read,write-uncovered"]);
  assert.equal(items[0]?.functionCoverage, 50);
});

test("parseIstanbul maps statements, functions, and branches to uncovered items directly", () => {
  const payload = {
    "src/math.ts": {
      s: { "1": 1, "2": 0 },
      f: { "1": 1, "2": 0 },
      b: { "1": [1, 0] },
      fnMap: {
        "1": { name: "add", loc: { start: { line: 1 } } },
        "2": { name: "multiply", loc: { start: { line: 7 } } },
      },
      statementMap: {
        "1": { start: { line: 2 } },
        "2": { start: { line: 8 } },
      },
      branchMap: {
        "1": { loc: { start: { line: 3 } } },
      },
    },
  };

  const items = parseIstanbul(JSON.stringify(payload));
  assert.equal(items.length, 1);
  assert.equal(items[0]?.file, "src/math.ts");
  assert.deepEqual(items[0]?.uncoveredFunctions, ["multiply"]);
  assert.deepEqual(items[0]?.uncoveredLines, [8]);
  assert.equal(items[0]?.uncoveredBranches.length, 1);
});

test("parseIstanbul treats a line with one hit statement as covered", () => {
  const payload = {
    "src/mixed.ts": {
      s: { "1": 1, "2": 0, "3": 0 },
      f: { "1": 0 },
      b: {},
      fnMap: { "1": { name: "missing", loc: { start: { line: 8 } } } },
      statementMap: {
        "1": { start: { line: 4 } },
        "2": { start: { line: 4 } },
        "3": { start: { line: 8 } },
      },
      branchMap: {},
    },
  };

  const items = parseIstanbul(JSON.stringify(payload));
  assert.equal(items.length, 1);
  assert.deepEqual(items[0]?.uncoveredLines, [8]);
  assert.equal(items[0]?.lineCoverage, 50);
});

test("parseIstanbul calculates line coverage from unique source lines", () => {
  const payload = {
    "src/repeated.ts": {
      s: { "1": 0, "2": 0, "3": 1 },
      f: {},
      b: {},
      fnMap: {},
      statementMap: {
        "1": { start: { line: 4 } },
        "2": { start: { line: 4 } },
        "3": { start: { line: 8 } },
      },
      branchMap: {},
    },
  };

  const items = parseIstanbul(JSON.stringify(payload));
  assert.equal(items[0]?.lineCoverage, 50);
  assert.deepEqual(items[0]?.uncoveredLines, [4]);
});

test("parseCobertura computes line and method coverage directly", () => {
  const xml = [
    '<coverage>',
    '  <packages>',
    '    <package name="main">',
    '      <classes>',
    '        <class name="Widget" filename="src/widget.ts">',
    '          <methods>',
    '            <method name="render">',
    '              <lines><line number="5" hits="2"/></lines>',
    '            </method>',
    '            <method name="destroy">',
    '              <lines><line number="10" hits="0"/></lines>',
    '            </method>',
    '          </methods>',
    '          <lines>',
    '            <line number="5" hits="2"/>',
    '            <line number="10" hits="0"/>',
    '          </lines>',
    '        </class>',
    '      </classes>',
    '    </package>',
    '  </packages>',
    '</coverage>',
  ].join('\n');

  const items = parseCobertura(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.file, "src/widget.ts");
  assert.deepEqual(items[0]?.uncoveredFunctions, ["destroy"]);
  assert.deepEqual(items[0]?.uncoveredLines, [10]);
  assert.equal(items[0]?.functionCoverage, 50);
  assert.equal(items[0]?.lineCoverage, 50);
});

test("parseCobertura accepts whitespace around the method hit attribute separator", () => {
  const xml = '<coverage><class filename="src/widget.ts"><methods>' +
    '<method name="render"><lines><line number="5" hits = \'2\'/></lines></method>' +
    '</methods><lines><line number="5" hits="2"/></lines></class></coverage>';

  const items = parseCobertura(xml);
  assert.equal(items.length, 0);
});

test("parseCobertura does not double count method lines or branches", () => {
  const xml = [
    '<coverage>',
    '  <packages>',
    '    <package name="main">',
    '      <classes>',
    '        <class name="Widget" filename="src/widget.ts">',
    '          <methods>',
    '            <method name="render">',
    '              <lines>',
    '                <line number="2" hits="1" branch="true" condition-coverage="50% (1/2)"/>',
    '              </lines>',
    '            </method>',
    '          </methods>',
    '          <lines>',
    '            <line number="1" hits="1" branch="false"/>',
    '            <line number="2" hits="1" branch="true" condition-coverage="50% (1/2)"/>',
    '            <line number="3" hits="1" branch="false"/>',
    '            <line number="4" hits="0" branch="false"/>',
    '          </lines>',
    '        </class>',
    '      </classes>',
    '    </package>',
    '  </packages>',
    '</coverage>',
  ].join('\n');

  const items = parseCobertura(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.file, "src/widget.ts");
  assert.deepEqual(items[0]?.uncoveredLines, [4]);
  assert.deepEqual(items[0]?.uncoveredBranches, ["1 branch(es) uncovered"]);
  assert.equal(items[0]?.lineCoverage, 75);
  assert.equal(items[0]?.branchCoverage, 50);
});

test("parseCobertura merges duplicate line entries using the highest hit count", () => {
  const xml = '<coverage><class filename="src/repeated.ts"><lines>' +
    '<line number="4" hits="0"/><line number="4" hits="3"/>' +
    '</lines></class></coverage>';

  const items = parseCobertura(xml);
  assert.equal(items.length, 0);
});

test("parseCobertura reads line attributes in either order", () => {
  const xml = '<coverage><class filename="src/reordered.ts"><lines>' +
    '<line hits="0" number="7"/></lines></class></coverage>';

  const items = parseCobertura(xml);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0]?.uncoveredLines, [7]);
  assert.equal(items[0]?.lineCoverage, 0);
});

test("parseCobertura decodes XML entities in filenames", () => {
  const xml = '<coverage><class filename="src/a&amp;b&#x2e;ts"><lines>' +
    '<line number="1" hits="0"/></lines></class></coverage>';

  const items = parseCobertura(xml);
  assert.equal(items[0]?.file, "src/a&b.ts");
});

test("parseCobertura decodes XML entities in method names", () => {
  const xml = '<coverage><class filename="src/widget.ts"><methods>' +
    '<method name="read&amp;write"><lines><line number="1" hits="0"/></lines></method>' +
    '</methods><lines><line number="1" hits="0"/></lines></class></coverage>';

  const items = parseCobertura(xml);
  assert.deepEqual(items[0]?.uncoveredFunctions, ["read&write"]);
});

test("parseCobertura accepts greater-than signs in preceding class attributes", () => {
  const xml = '<coverage><class name="Widget>Panel" filename="src/widget.ts">' +
    '<lines><line number="1" hits="0"/></lines></class></coverage>';

  const items = parseCobertura(xml);
  assert.equal(items[0]?.file, "src/widget.ts");
  assert.deepEqual(items[0]?.uncoveredLines, [1]);
});

test("parseCobertura accepts single-quoted class filenames", () => {
  const xml = "<coverage><class filename='src/widget.ts'><lines>" +
    '<line number="1" hits="0"/></lines></class></coverage>';

  const items = parseCobertura(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.file, "src/widget.ts");
  assert.deepEqual(items[0]?.uncoveredLines, [1]);
});

test("parseCobertura ignores line records inside XML comments", () => {
  const xml = '<coverage><class filename="src/covered.ts"><lines>' +
    '<!-- <line number="2" hits="0"/> -->' +
    '<line number="1" hits="1"/></lines></class></coverage>';

  assert.deepEqual(parseCobertura(xml), []);
});

test("parseCobertura accepts explicitly closed empty line elements", () => {
  const xml = '<coverage><class filename="src/closed.ts"><methods>' +
    '<method name="missing"><lines><line hits="0"></line></lines></method>' +
    '</methods><lines><line number="7" hits="0"></line></lines></class></coverage>';

  const items = parseCobertura(xml);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0]?.uncoveredFunctions, ["missing"]);
  assert.deepEqual(items[0]?.uncoveredLines, [7]);
  assert.equal(items[0]?.functionCoverage, 0);
  assert.equal(items[0]?.lineCoverage, 0);
  assert.deepEqual(parseCobertura(xml.replaceAll('hits="0"', 'hits="1"')), []);
});

test("parseCobertura parses single-quoted condition coverage attributes", () => {
  const xml = `<coverage><class filename="src/branch.ts"><lines>` +
    `<line number="1" hits="1" branch="true" condition-coverage='50% (1/2)'/>` +
    `</lines></class></coverage>`;

  const items = parseCobertura(xml);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0]?.uncoveredBranches, ["1 branch(es) uncovered"]);
  assert.equal(items[0]?.branchCoverage, 50);
});

test("parseCobertura parses single-quoted method names", () => {
  const xml = `<coverage><class filename="src/widget.ts"><methods>` +
    `<method name='render'><lines><line number="1" hits="0"/></lines></method>` +
    `</methods><lines><line number="1" hits="0"/></lines></class></coverage>`;

  const items = parseCobertura(xml);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0]?.uncoveredFunctions, ["render"]);
  assert.equal(items[0]?.functionCoverage, 0);
});

test("parseCobertura counts covered method lines with single-quoted hits", () => {
  const xml = '<coverage><class filename="src/widget.ts"><methods>' +
    '<method name="run"><lines><line number="1" hits=\'1\'/></lines></method>' +
    '</methods><lines><line number="1" hits="1"/></lines></class></coverage>';

  const items = parseCobertura(xml);
  assert.equal(items.length, 0);
});

test("parseCobertura accepts single-quoted XML attributes", () => {
  const xml = [
    "<coverage>",
    "  <class filename = 'src/widget.ts'>",
    "    <methods>",
    "      <method name = 'destroy'>",
    "        <lines><line number = '10' hits = '0'/></lines>",
    "      </method>",
    "    </methods>",
    "    <lines><line number = '10' hits = '0' branch = 'true' condition-coverage = '50% (1/2)'/></lines>",
    "  </class>",
    "</coverage>",
  ].join("\n");

  const items = parseCobertura(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.file, "src/widget.ts");
  assert.deepEqual(items[0]?.uncoveredFunctions, ["destroy"]);
  assert.deepEqual(items[0]?.uncoveredLines, [10]);
  assert.deepEqual(items[0]?.uncoveredBranches, ["1 branch(es) uncovered"]);
  assert.equal(items[0]?.functionCoverage, 0);
  assert.equal(items[0]?.lineCoverage, 0);
  assert.equal(items[0]?.branchCoverage, 50);

  // Names with an unrelated prefix and text inside another attribute must
  // not override the actual Cobertura attributes.
  const withUnrelatedAttributes = xml
    .replaceAll("number = '10'", "data-number='99' number = '10'")
    .replaceAll("hits = '0'", "data-hits='2' hits = '0'")
    .replace("name = 'destroy'", "data-name='other' name = 'destroy'")
    .replace("condition-coverage = '50% (1/2)'", "data-condition-coverage='100% (2/2)' condition-coverage = '50% (1/2)'");
  assert.deepEqual(parseCobertura(withUnrelatedAttributes), items);
});

test("parseCobertura combines classes that share a filename", () => {
  const xml = [
    '<coverage>',
    '  <packages><package><classes>',
    '    <class name="First" filename="src/shared.ts">',
    '      <lines>',
    '        <line number="1" hits="1"/>',
    '        <line number="2" hits="0"/>',
    '      </lines>',
    '    </class>',
    '    <class name="Second" filename="src/shared.ts">',
    '      <lines>',
    '        <line number="3" hits="0"/>',
    '        <line number="4" hits="1"/>',
    '      </lines>',
    '    </class>',
    '  </classes></package></packages>',
    '</coverage>',
  ].join('\n');

  const items = parseCobertura(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.file, "src/shared.ts");
  assert.deepEqual(items[0]?.uncoveredLines, [2, 3]);
  assert.equal(items[0]?.lineCoverage, 50);
});

test("parseCobertura merges overlapping lines and aggregates class metrics", () => {
  const xml = [
    '<coverage>',
    '  <packages><package><classes>',
    '    <class name="Partial" filename="src/shared.ts">',
    '      <methods>',
    '        <method name="coveredFirst"><lines><line number="20" hits="1"/></lines></method>',
    '        <method name="uncoveredFirst"><lines><line number="10" hits="0"/></lines></method>',
    '      </methods>',
    '      <lines>',
    '        <line number="10" hits="0"/>',
    '        <line number="20" hits="1"/>',
    '        <line number="30" hits="1" condition-coverage="50% (1/2)"/>',
    '      </lines>',
    '    </class>',
    '    <class name="Full" filename="src/shared.ts">',
    '      <methods>',
    '        <method name="coveredSecond"><lines><line number="40" hits="1"/></lines></method>',
    '      </methods>',
    '      <lines>',
    '        <line number="10" hits="1"/>',
    '        <line number="30" hits="1" condition-coverage="100% (2/2)"/>',
    '        <line number="40" hits="1"/>',
    '      </lines>',
    '    </class>',
    '  </classes></package></packages>',
    '</coverage>',
  ].join('\n');

  const items = parseCobertura(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.file, "src/shared.ts");
  assert.deepEqual(items[0]?.uncoveredFunctions, ["uncoveredFirst"]);
  assert.deepEqual(items[0]?.uncoveredLines, []);
  assert.deepEqual(items[0]?.uncoveredBranches, ["1 branch(es) uncovered"]);
  assert.equal(items[0]?.lineCoverage, 100);
  assert.equal(items[0]?.functionCoverage, 67);
  assert.equal(items[0]?.branchCoverage, 75);
});
