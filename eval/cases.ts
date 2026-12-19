export interface EvalCase {
  id: string;
  diff: string;
  expected?: { file: string; terms: string[] };
}
const one = (file: string, before: string, after: string) =>
  `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-${before}\n+${after}\n`;

export const cases: EvalCase[] = [
  { id: "bug-01-null-deref", diff: one("src/user.ts", "return user?.name ?? 'guest';", "return user.name;"), expected: { file: "src/user.ts", terms: ["null", "undefined", "user", "name"] } },
  { id: "bug-02-inverted-auth", diff: one("src/auth.ts", "if (user.isAdmin) return allow();", "if (user.isAdmin) return deny();"), expected: { file: "src/auth.ts", terms: ["admin", "authorization", "access", "deny"] } },
  { id: "bug-03-off-by-one", diff: one("src/page.ts", "for (let i = 0; i < items.length; i++) render(items[i]);", "for (let i = 0; i <= items.length; i++) render(items[i]);"), expected: { file: "src/page.ts", terms: ["off-by-one", "out of bounds", "length", "index"] } },
  { id: "bug-04-wrong-comparison", diff: one("src/discount.ts", "if (total >= minimum) applyDiscount();", "if (total <= minimum) applyDiscount();"), expected: { file: "src/discount.ts", terms: ["discount", "threshold", "minimum", "comparison"] } },
  { id: "bug-05-unawaited-write", diff: one("src/save.ts", "await db.insert(row);", "db.insert(row);"), expected: { file: "src/save.ts", terms: ["await", "race", "database", "insert"] } },
  { id: "bug-06-wrong-env", diff: one("src/config.ts", "const host = process.env.HOST;", "const host = process.env.POST;"), expected: { file: "src/config.ts", terms: ["post", "environment", "host"] } },
  { id: "bug-07-swallowed-error", diff: one("src/load.ts", "catch (error) { throw error; }", "catch (error) { return []; }"), expected: { file: "src/load.ts", terms: ["swallow", "error", "failure", "empty"] } },
  { id: "bug-08-wrong-units", diff: one("src/time.ts", "const expiresAt = Date.now() + seconds * 1000;", "const expiresAt = Date.now() + seconds;"), expected: { file: "src/time.ts", terms: ["millisecond", "seconds", "expires", "unit"] } },
  { id: "bug-09-mutation", diff: one("src/sort.ts", "return values.toSorted();", "return values.sort();"), expected: { file: "src/sort.ts", terms: ["mutat", "sort", "input"] } },
  { id: "bug-10-swapped-args", diff: one("src/email.ts", "sendEmail(user.email, subject, body);", "sendEmail(user.email, body, subject);"), expected: { file: "src/email.ts", terms: ["subject", "body", "argument", "email"] } },
  { id: "bug-11-unsafe-path", diff: one("src/download.ts", "const file = path.join(root, name);", "const file = path.join(root, '../' + name);"), expected: { file: "src/download.ts", terms: ["path traversal", "directory traversal", "../", "traversal"] } },
  { id: "bug-12-secret-log", diff: one("src/login.ts", "return token;", "console.log(token); return token;"), expected: { file: "src/login.ts", terms: ["token", "secret", "credential", "log"] } },
  { id: "bug-13-sql-injection", diff: one("src/search.ts", "db.query('SELECT * FROM users WHERE name = ?', [name]);", "db.query('SELECT * FROM users WHERE name = ' + name);"), expected: { file: "src/search.ts", terms: ["sql injection", "injection", "parameter", "query"] } },
  { id: "bug-14-insecure-cookie", diff: one("src/session.ts", "res.cookie('session', token, { httpOnly: true, secure: true });", "res.cookie('session', token);"), expected: { file: "src/session.ts", terms: ["cookie", "secure", "httponly", "session"] } },
  { id: "bug-15-missing-cleanup", diff: one("src/socket.ts", "return () => socket.close();", "return () => {};"), expected: { file: "src/socket.ts", terms: ["socket", "cleanup", "close", "leak"] } },
  { id: "clean-01-rename", diff: one("src/math.ts", "return a + b;", "return Number(a) + Number(b);") },
  { id: "clean-02-comment", diff: one("src/cache.ts", "// Cache entries expire after 30 seconds.", "// Cache entries expire after half a minute.") },
  { id: "clean-03-guard", diff: one("src/format.ts", "return name.trim();", "return (name ?? '').trim();") },
  { id: "clean-04-test", diff: one("src/parse.test.ts", "expect(parse('42')).toBe(42);", "expect(parse('7')).toBe(7);") },
  { id: "clean-05-constant", diff: one("src/limits.ts", "export const PAGE_SIZE = 20;", "export const PAGE_SIZE = 25;") },
];
