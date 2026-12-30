const test = require('node:test');
const assert = require('node:assert');
const d = require('../out/detect.js');

const body = (n, line = '  x();') => Array(n).fill(line).join('\n');
const all = { blankLines: true, comments: true, docstrings: true };
const scan = (text, language) =>
	d.detectFromText(text, language).map(f => `${f.name}:${f.startLine + 1}-${f.endLine + 1}:${
		d.countBodyLines(f, d.classifyLines(text, language), all)}`);

test('python functions, nesting, multi-line headers and strings', () => {
	assert.deepStrictEqual(scan(`def f(\n    a: int = 1,\n) -> int:\n${body(50, '    x()')}\n\nd = {\n  1: 2,\n}\n`, 'python'),
		['f:1-53:50']);
	assert.deepStrictEqual(scan('class A:\n  def a(self):\n    """doc\nlow indent\n    """\n    # def no():\n    def b():\n      pass\n    return 1\n\n  async def c(self): pass\n', 'python'),
		['a:2-9:7', 'b:7-8:1', 'c:11-11:0']);
	assert.deepStrictEqual(scan('def f():\n  s = """\nx\n"""\n  return s\ny = 1\n', 'python'), ['f:1-5:4']);
});

test('classes and structs are not functions', () => {
	const method = name => `  void ${name}() {\n${body(10)}\n  }\n`;
	assert.deepStrictEqual(scan(`class A {\npublic:\n${method('a')}${method('b')}};\nstruct S {\n${body(40, '  int a;')}\n};\n`, 'cpp'),
		['a:3-14:10', 'b:15-26:10']);
});

test('braces in strings, characters and comments are ignored', () => {
	const text = 'void f() {\n  puts("{");\n  c = \'}\'; // }\n  /* { */\n}\n';
	assert.strictEqual(d.findBraceError(text, 'c'), undefined);
	assert.deepStrictEqual(scan(text, 'c'), ['f:1-5:3']);
	assert.strictEqual(d.findBraceError('const a = /[{]/; const b = `{${"}"}`;', 'javascript'), undefined);
	assert.strictEqual(d.findBraceError('fn f<\'a>(x: &\'a str) { }', 'rust'), undefined);
});

test('brace errors', () => {
	assert.deepStrictEqual(d.findBraceError('int f() {\n}\n}', 'c'), { kind: 'extra', line: 2 });
	assert.deepStrictEqual(d.findBraceError('int f() {\n', 'c'), { kind: 'unclosed', line: 0 });
	assert.strictEqual(d.findBraceError('#ifdef A\nint f() {\n#else\nint g() {\n#endif\n}\n', 'c'), undefined);
	assert.strictEqual(d.findBraceError('{', 'plaintext'), undefined);
});

test('C and C++ forms', () => {
	assert.deepStrictEqual(scan('int main(void)\n{\n  if (x) {\n  }\n  LIST_FOREACH(a, b) {\n  }\n  int a[] = {1};\n}\n', 'c'), ['main:1-8:5']);
	assert.deepStrictEqual(scan('template <class T>\nT max(T a, T b) {\n  return a;\n}\nFoo::Foo(int x) : a{x}, b{2} {\n  y;\n}\nbool operator==(A a) const noexcept {\n}\nstruct P make(int x) {\n}\n', 'cpp'),
		['max:2-4:1', 'Foo:5-7:1', 'operator==:8-9:0', 'make:10-11:0']);
	assert.deepStrictEqual(scan('void f() {\n  auto g = [&](int a) {\n    a;\n  };\n}\n', 'cpp'), ['f:1-5:3', 'g:2-4:1']);
});

test('C++ namespaces are not functions (issue #2)', () => {
	const text = `namespace app::inner {\nnamespace {\nvoid a() {\n${body(20)}\n}\nvoid b() {\n${body(20)}\n}\n}\n}\n`;
	assert.deepStrictEqual(scan(text, 'cpp'), ['a:3-24:20', 'b:25-46:20']);
});

test('JavaScript and TypeScript forms', () => {
	assert.deepStrictEqual(scan('const x = 1\nif (x) {\n}\nfunction f({ a, b }) {\n  a\n}\nconst g = async (a) => {\n  a\n}\non("x", function () {\n  1\n})\nclass A {\n  m(): { a: number } {\n    1\n  }\n}\n', 'typescript'),
		['f:4-6:1', 'g:7-9:1', ':10-12:1', 'm:14-16:1']);
});

test('Java, Go, Rust and PHP forms', () => {
	assert.deepStrictEqual(scan('@A("x") class C {\n  @Override\n  public int f() throws E {\n    r = new R() {\n      public void run() {\n      }\n    };\n    l.each(x -> {\n    });\n  }\n}\n', 'java'),
		['f:3-10:6', 'run:5-6:0', ':8-9:0']);
	assert.deepStrictEqual(scan('type F func(int)\ntype S struct {\n}\nfunc (s *S) Get(a int) int {\n\tif a := g(); h(a) {\n\t}\n}\n', 'go'), ['Get:4-7:2']);
	assert.deepStrictEqual(scan('impl A {\n  fn f(&self) -> i32 {\n    1\n  }\n}\n', 'rust'), ['f:2-4:1']);
	assert.deepStrictEqual(scan('<?php\n# {\nfunction f($a) {\n  1;\n}\n', 'php'), ['f:3-5:1']);
});

test('unsupported languages are not reported as having no functions', () => {
	assert.strictEqual(d.detectFromText('def f\nend', 'ruby'), undefined);
});

test('body length of a known range', () => {
	const count = (text, language) => {
		const lines = d.maskSource(text, language).split('\n');
		const range = d.findBody(lines, language, { line: 0, character: 0 },
			{ line: lines.length - 1, character: lines[lines.length - 1].length });
		return d.countBodyLines(range, d.classifyLines(text, language), all);
	};
	assert.strictEqual(count(`int f(int a,\n      int b)\n{\n${body(30)}\n}`, 'c'), 30);
	assert.strictEqual(count(`f({ a }): { b: 1 } {\n${body(30)}\n}`, 'typescript'), 30);
	assert.strictEqual(count(`f = () =>\n${body(31, ' a +')}`, 'javascript'), 31);
	assert.strictEqual(count(`@dec\ndef f(a,\n      b):\n${body(30, '  x()')}\n`, 'python'), 30);
	assert.strictEqual(count(`def f\n${body(30, '  x { }')}\nend`, 'ruby'), 30);
});

test('variables and properties that hold functions', () => {
	const js = text => d.declaresFunction(text, 'typescript');
	for (const yes of ['f = () => 1', 'f: (a) => void = (a) => {}', 'f = async x => x', 'f: function () {}',
		'get f() { }', 'f = <T,>(a: T): T => a']) {
		assert.ok(js(yes), yes);
	}
	for (const no of ['f = 1', 'f = (1 + 2)', 'f = g(() => 1)', 'f', 'f: { a: 1 }']) {
		assert.ok(!js(no), no);
	}
	assert.ok(d.declaresFunction('@property\ndef f(self):\n  pass', 'python'));
});

test('line kinds and counting options', () => {
	assert.deepStrictEqual(d.classifyLines('/* a\n\n b */\nx; // c\n\n// d\n"/*";\n#if 1', 'c'),
		['comment', 'comment', 'comment', 'code', 'blank', 'comment', 'code', 'code']);
	assert.deepStrictEqual(d.classifyLines('x = `a\n\n// b`;', 'javascript'), ['code', 'code', 'code']);
	assert.deepStrictEqual(d.classifyLines('# a\nx $# b\n\'# c\'', 'shellscript'), ['comment', 'code', 'code']);
	assert.deepStrictEqual(d.classifyLines('--[[ a\nb ]]\nx -- c\n-- d', 'lua'), ['comment', 'comment', 'code', 'comment']);

	const python = 'def f():\n    # c\n    r"""doc\n\n    more\n    """\n\n    s = """a\n\n"""\n    return s\n';
	const [fn] = d.detectFromText(python, 'python');
	const count = options => d.countBodyLines(fn, d.classifyLines(python, 'python'), { ...all, ...options });
	assert.strictEqual(count({}), 10);
	assert.strictEqual(count({ docstrings: false }), 6);
	assert.strictEqual(count({ comments: false }), 9);
	assert.strictEqual(count({ blankLines: false }), 9);
	assert.strictEqual(count({ blankLines: false, comments: false, docstrings: false }), 4);
});

test('limit input', () => {
	assert.strictEqual(d.parseLimit(' 45 '), 45);
	for (const bad of ['30abc', '2.9', '0', '-5', '']) {
		assert.strictEqual(d.parseLimit(bad), undefined, bad);
	}
});

test('lines in copied text', () => {
	for (const [text, n] of [['', 0], ['a', 1], ['a\n', 1], ['a\r\nb\r\n', 2], ['a\n\nb', 3]]) {
		assert.strictEqual(d.countTextLines(text), n, JSON.stringify(text));
	}
});

test('selected lines', () => {
	const s = (a, ac, b, bc) => ({ start: { line: a, character: ac }, end: { line: b, character: bc } });
	assert.strictEqual(d.countSelectedLines([s(0, 0, 2, 5), s(10, 0, 12, 5)]), 6);
	assert.strictEqual(d.countSelectedLines([s(0, 0, 3, 0)]), 3);
	assert.strictEqual(d.countSelectedLines([s(2, 0, 2, 5), s(0, 0, 0, 5), s(1, 0, 1, 5)]), 3);
	assert.strictEqual(d.countSelectedLines([s(4, 1, 4, 3), s(4, 6, 4, 8)]), 1);
	assert.strictEqual(d.countSelectedLines([s(4, 1, 4, 1)]), 0);
});
