// Every route registered on the Express app, read from its router stack (not from source text), with the names of the guards on
// each route and whether it sits behind the global /api gate (the `authenticate` layer registered with app.use).
// Handler names are kept visible by the wrapper in src/app.js.
const GUARDS = ['authenticate', 'requireTeacher', 'requireStudent', 'requireAdmin', 'refuseAdmin'];

function inventory(app) {
  const stack = app._router.stack;
  const gate = stack.findIndex((layer) => !layer.route && layer.name === 'authenticate');
  const routes = [];
  stack.forEach((layer, index) => {
    if (!layer.route) return;
    const paths = [].concat(layer.route.path);
    for (const method of Object.keys(layer.route.methods)) for (const path of paths) {
      const handlers = layer.route.stack.map((entry) => entry.name);
      routes.push({ method: method.toUpperCase(), path, key: `${method.toUpperCase()} ${path}`, handlers,
        guards: GUARDS.filter((name) => handlers.includes(name)), behindGate: gate !== -1 && index > gate });
    }
  });
  return { gate, routes };
}

// Rows of contracts/api-routes.md: | METHOD | `/path` | guards |
function contractRoutes(markdown) {
  const out = [];
  for (const line of markdown.split('\n')) {
    const match = /^\|\s*(GET|POST|PUT|PATCH|DELETE)\s*\|\s*`([^`]+)`\s*\|\s*(.*?)\s*\|\s*$/.exec(line);
    if (!match) continue;
    const text = match[3];
    out.push({ method: match[1], path: match[2], key: `${match[1]} ${match[2]}`, isPublic: /public/.test(text), guards: GUARDS.filter((name) => text.split(/[^A-Za-z]+/).includes(name)) });
  }
  return out;
}

// A request path for a route pattern, with every :param filled in.
const concretePath = (pattern, values = {}) => pattern.replace(/:(\w+)/g, (_m, name) => String(values[name] ?? (name === 'kind' ? 'models' : name === 'item_type' ? 'model' : 1)));

module.exports = { inventory, contractRoutes, concretePath, GUARDS };
