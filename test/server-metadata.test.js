import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("server.json versions match package.json", () => {
  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
  const server = JSON.parse(fs.readFileSync("server.json", "utf8"));

  assert.equal(
    server.version,
    pkg.version,
    `server.json version ${server.version} must match package.json version ${pkg.version}`,
  );
  assert.equal(
    server.name,
    pkg.mcpName,
    `server.json name ${server.name} must match package.json mcpName ${pkg.mcpName}`,
  );

  const npmPackages = server.packages?.filter(
    (entry) => entry.registryType === "npm" && entry.identifier === pkg.name,
  );
  assert.ok(
    npmPackages && npmPackages.length > 0,
    `server.json must list an npm package for ${pkg.name}`,
  );

  for (const entry of npmPackages) {
    assert.equal(
      entry.version,
      pkg.version,
      `server.json npm package version ${entry.version} must match package.json version ${pkg.version}`,
    );
  }
});
