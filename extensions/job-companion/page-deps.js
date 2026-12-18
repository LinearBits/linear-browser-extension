// Runs a page-injected function's declared self-contained `pageDeps` in the
// target tab/frame before executing the main function, and provides the local
// module-load bootstrap so direct Node/Vitest calls see the same registrations.
export function bootstrapPageDeps(deps = []) {
  for (const dep of deps) {
    if (typeof dep === 'function') dep();
    else if (dep && typeof dep.func === 'function') dep.func(...(dep.args || []));
  }
}

export async function executeScriptWithDeps(scripting, details) {
  const deps = Array.isArray(details?.func?.pageDeps) ? details.func.pageDeps : [];
  if (deps.length) {
    await Promise.all(
      deps.map((dep) =>
        typeof dep === 'function'
          ? scripting.executeScript({ target: details.target, func: dep })
          : scripting.executeScript({ target: details.target, func: dep.func, args: dep.args }),
      ),
    );
  }
  return scripting.executeScript(details);
}
