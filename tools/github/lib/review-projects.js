/**
 * The projects that a review can touch (#1088). A project is a directory under apps/ or libs/ with
 * an AGENTS.md. Its optional review.json holds what is specific to that project, so the rules in
 * review-level.js name no project.
 *
 *   {
 *     "docs": ["PRD.md"],            The reviewer always reads these. From the repo root.
 *     "low": ["src/components/**"],  A small change here can merge with no person.
 *     "high": ["src/leads/**"],      Always high.
 *     "checklists": [{ "paths": ["src/**"], "read": ".agents/agents/x.md" }]
 *   }
 *
 * `low`, `high` and `paths` start at the project directory. `*` stops at a slash and `**` does not.
 * A pattern that matches a directory also covers everything below it.
 */

const fs = require('fs');
const path = require('path');

const KEYS = ['docs', 'low', 'high', 'checklists'];
const SKIP = new Set(['node_modules', 'dist', 'build', 'coverage', 'tmp', '.next']);

const isTextList = (value) =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string' && entry);

function globToRegExp(glob) {
  const source = glob
    .split(/(\*\*\/|\*\*|\*)/)
    .map((part) => {
      if (part === '**/') return '(?:.*/)?';
      if (part === '**') return '.*';
      if (part === '*') return '[^/]*';
      return part.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return new RegExp(`^${source}(?:/.*)?$`, 'i');
}

const matcher = (globs) => {
  const patterns = globs.map(globToRegExp);
  return (file) => patterns.some((pattern) => pattern.test(file));
};

/** Throws on a key or a value that it does not know, because a typo would drop a rule silently. */
function parseProject(dir, config = {}) {
  const fail = (text) => {
    throw new Error(`${dir}/review.json: ${text}`);
  };
  for (const key of Object.keys(config)) if (!KEYS.includes(key)) fail(`unknown key "${key}"`);
  for (const key of ['docs', 'low', 'high']) {
    if (config[key] !== undefined && !isTextList(config[key])) fail(`"${key}" is not a text list`);
  }
  const checklists = config.checklists || [];
  if (!Array.isArray(checklists)) fail('"checklists" is not a list');
  for (const entry of checklists) {
    if (!entry || !isTextList(entry.paths) || typeof entry.read !== 'string') {
      fail('a checklist needs "paths" and "read"');
    }
  }
  return {
    dir,
    guide: `${dir}/AGENTS.md`,
    docs: config.docs || [],
    isLow: matcher(config.low || []),
    isHigh: matcher(config.high || []),
    checklists: checklists.map(({ paths, read }) => ({ test: matcher(paths), read })),
  };
}

function loadProjects(root) {
  const projects = [];
  const walk = (dir) => {
    const full = path.join(root, dir);
    if (!fs.existsSync(full)) return;
    const entries = fs.readdirSync(full, { withFileTypes: true });
    if (entries.some((entry) => entry.name === 'AGENTS.md')) {
      const file = path.join(full, 'review.json');
      const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : {};
      projects.push(parseProject(dir, config));
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !SKIP.has(entry.name) && !entry.name.startsWith('.')) {
        walk(`${dir}/${entry.name}`);
      }
    }
  };
  for (const top of ['apps', 'libs']) walk(top);
  return projects;
}

/** The nearest project that holds the path, with the path inside it, or null. */
function projectOf(projects, file) {
  const [project] = projects
    .filter(({ dir }) => file.startsWith(`${dir}/`))
    .sort((a, b) => b.dir.length - a.dir.length);
  return project ? { project, inside: file.slice(project.dir.length + 1) } : null;
}

module.exports = { parseProject, loadProjects, projectOf };
