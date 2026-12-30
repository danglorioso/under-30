/**************************************************************
 *
 *                     detect.ts
 *
 *            Project: Under 30 VSCode Extension
 *
 *     Summary: Editor-independent logic for finding functions and measuring
 *              their bodies. Nothing here imports 'vscode', so it can be
 *              tested with plain Node.
 *
 *              A function's length is the number of lines in its body. The
 *              signature and the lines holding the outer braces (or a closing
 *              "end") are not counted. Blank lines, comments and docstrings
 *              count unless the user's settings leave them out.
 *
 **************************************************************/

/** First and last lines of a body; the last precedes the first if it is empty. */
export interface BodyRange {
	bodyStart: number;
	bodyEnd: number;
}

/** A detected function. Line numbers are zero-based. */
export interface FunctionInfo extends BodyRange {
	name: string;
	startLine: number;
	endLine: number;
}

export interface Position {
	line: number;
	character: number;
}

export interface BraceError {
	kind: 'extra' | 'unclosed';
	line: number;
}

const JS_LANGUAGES = new Set(['javascript', 'javascriptreact',
							  'typescript', 'typescriptreact']);
const PREPROCESSOR_LANGUAGES = new Set(['c', 'cpp', 'cuda-cpp', 'csharp']);
const CPP_LANGUAGES = new Set(['cpp', 'cuda-cpp']);
// Languages in which every function is introduced by a keyword
const KEYWORD_LANGUAGES = new Set(['go', 'rust', 'php']);
const BRACE_LANGUAGES = new Set([...JS_LANGUAGES, ...PREPROCESSOR_LANGUAGES,
								 ...KEYWORD_LANGUAGES, 'java']);

// Languages known only for their comments, used when counting lines
const HASH_COMMENT_LANGUAGES = new Set(['ruby', 'shellscript', 'perl', 'r', 'julia', 'elixir',
										'coffeescript', 'powershell', 'nim', 'gdscript']);
const DASH_COMMENT_LANGUAGES = new Set(['lua', 'sql', 'haskell', 'elm', 'ada']);

/** Languages without "//" comments, in which '...' is usually a string. */
function isQuoteLanguage(languageId: string): boolean {
	return languageId === 'python' || HASH_COMMENT_LANGUAGES.has(languageId)
		|| DASH_COMMENT_LANGUAGES.has(languageId);
}

export function isJavaScriptLike(languageId: string): boolean {
	return JS_LANGUAGES.has(languageId);
}

/** Whether functions can be found without help from a language extension. */
export function hasFallback(languageId: string): boolean {
	return languageId === 'python' || BRACE_LANGUAGES.has(languageId);
}

/* ------------------------------ Masking ------------------------------ */

/** Returns the index just past a template literal starting at `start`. */
function endOfTemplate(text: string, start: number): number {
	let i = start + 1;
	while (i < text.length && text[i] !== '`') {
		if (text[i] === '\\') {
			i += 2;
		} else if (text.startsWith('${', i)) {
			let depth = 1;
			i += 2;
			while (i < text.length && depth > 0) {
				if (text[i] === '`') {
					i = endOfTemplate(text, i);
					continue;
				}
				if (text[i] === '{') { depth++; }
				if (text[i] === '}') { depth--; }
				i++;
			}
		} else {
			i++;
		}
	}
	return Math.min(i + 1, text.length);
}

function endOfDelimited(text: string, from: number, close: string): number {
	const end = text.indexOf(close, from);
	return end < 0 ? text.length : end + close.length;
}

function matchAt(pattern: RegExp, text: string, index: number): string | undefined {
	pattern.lastIndex = index;
	return pattern.exec(text)?.[0];
}

/** If a string literal starts at `i`, returns the index just past it. */
function endOfString(text: string, i: number, languageId: string): number | undefined {
	const char = text[i];
	const isJs = isJavaScriptLike(languageId);
	const isPython = languageId === 'python';

	if (isPython || languageId === 'java' || languageId === 'csharp') {
		const triple = char.repeat(3);
		if ((char === '"' || (isPython && char === '\'')) && text.startsWith(triple, i)) {
			let end = i + 3;
			while (end < text.length && !text.startsWith(triple, end)) {
				end += text[end] === '\\' ? 2 : 1;
			}
			return Math.min(end + 3, text.length);
		}
	}
	if (char === '`') {
		if (isJs) { return endOfTemplate(text, i); }
		if (languageId === 'go') { return endOfDelimited(text, i + 1, '`'); }
		return undefined;
	}
	if (char === '"') {
		if (CPP_LANGUAGES.has(languageId) && /(^|[^\w])(u8|[uUL])?R$/.test(text.slice(Math.max(0, i - 4), i))) {
			const open = matchAt(/"([^()\\\s]{0,16})\(/y, text, i);
			if (open) {
				return endOfDelimited(text, i + open.length, `)${open.slice(1, -1)}"`);
			}
		}
		if (languageId === 'csharp' && /@\$?$/.test(text.slice(Math.max(0, i - 2), i))) {
			return i + (matchAt(/"(?:[^"]|"")*"?/y, text, i) as string).length;
		}
		// Rust and PHP strings may span lines; elsewhere, only with a backslash
		const pattern = languageId === 'rust' || languageId === 'php'
			? /"(?:[^"\\]|\\[^])*"/y : /"(?:[^"\\\n]|\\\r?\n|\\.)*"/y;
		const match = matchAt(pattern, text, i);
		return match === undefined ? undefined : i + match.length;
	}
	if (char === '\'') {
		// Outside these languages a quote is a character literal, or else a
		// Rust lifetime or C++ digit separator, which is left alone
		const pattern = isJs || isQuoteLanguage(languageId) ? /'(?:[^'\\\n]|\\\r?\n|\\.)*'/y
			: languageId === 'php' ? /'(?:[^'\\]|\\[^])*'/y
			: /'(?:[^'\\\n]|\\[^'\n][^'\n]{0,10}|\\')'/y;
		const match = matchAt(pattern, text, i);
		return match === undefined ? undefined : i + match.length;
	}
	if (char === '/' && isJs) {
		// A slash starts a regular expression only where a value is expected
		const before = text.slice(Math.max(0, i - 80), i).trimEnd();
		if (before === '' || /[(,=:[!&|?{;]$|\b(return|typeof|case)$/.test(before)) {
			const match = matchAt(/\/(?:[^/\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\//y, text, i);
			return match === undefined ? undefined : i + match.length;
		}
	}
	return undefined;
}

interface Token {
	kind: 'string' | 'comment' | 'directive';
	end: number;
}

/** If a comment or preprocessor directive starts at `i`, returns it. */
function readComment(text: string, i: number, languageId: string): Token | undefined {
	const char = text[i];
	const restOfLine = () => i + (matchAt(/[^\n]*/y, text, i) as string).length;
	const comment = (end: number): Token => ({ kind: 'comment', end });

	if (char === '#') {
		if (languageId === 'python' || (languageId === 'php' && text[i + 1] !== '[')) {
			return comment(restOfLine());
		}
		// Elsewhere "#" also has uses inside a word, such as "$#" in a shell
		if (HASH_COMMENT_LANGUAGES.has(languageId) && /^$|\s/.test(text[i - 1] ?? '')) {
			return comment(restOfLine());
		}
		const lineStart = text.lastIndexOf('\n', i - 1) + 1;
		if (PREPROCESSOR_LANGUAGES.has(languageId) && text.slice(lineStart, i).trim() === '') {
			return { kind: 'directive',
					 end: i + (matchAt(/(?:\\\r?\n|[^\n])*/y, text, i) as string).length };
		}
	} else if (char === '-' && DASH_COMMENT_LANGUAGES.has(languageId) && text[i + 1] === '-') {
		return comment(languageId === 'lua' && text.startsWith('--[[', i)
			? endOfDelimited(text, i + 4, ']]') : restOfLine());
	} else if (char === '/' && !isQuoteLanguage(languageId)) {
		if (text[i + 1] === '/') { return comment(restOfLine()); }
		if (text[i + 1] === '*') { return comment(endOfDelimited(text, i + 2, '*/')); }
	}
	return undefined;
}

function readToken(text: string, i: number, languageId: string): Token | undefined {
	const comment = readComment(text, i, languageId);
	if (comment) {
		return comment;
	}
	const end = endOfString(text, i, languageId);
	return end === undefined ? undefined : { kind: 'string', end };
}

/**
 * Blanks out comments and string contents so that brackets inside them are
 * not mistaken for code. The result has the same length and line breaks as the
 * input. Comments become spaces and strings become runs of double quotes, or
 * of single quotes on any line after a string's first.
 */
export function maskSource(text: string, languageId: string): string {
	let out = '';
	let i = 0;
	while (i < text.length) {
		const token = readToken(text, i, languageId);
		if (!token) {
			out += text[i++];
			continue;
		}
		const isString = token.kind === 'string';
		const [first, ...rest] = text.slice(i, token.end).split('\n');
		const fill = (line: string, char: string) => line.replace(/[^\r]/g, char);
		out += [fill(first, isString ? '"' : ' '),
			...rest.map(line => fill(line, isString ? '\'' : ' '))].join('\n');
		i = token.end;
	}
	return out;
}

/* --------------------------- Counting lines --------------------------- */

export type LineKind = 'code' | 'blank' | 'comment' | 'docstring';

/** Kinds of line that count toward a function's length, besides code. */
export interface CountOptions {
	blankLines: boolean;
	comments: boolean;
	docstrings: boolean;
}

/** Marks the lines of docstrings that directly follow a Python def or class. */
function markDocstrings(text: string, kinds: LineKind[], startsInString: boolean[]): void {
	const lines = maskSource(text, 'python').split('\n');
	lines.forEach((line, i) => {
		if (startsInString[i] || !/^\s*(?:(?:async\s+)?def|class)\s/.test(line)) {
			return;
		}
		let at = pythonHeaderEnd(lines, i, lines.length - 1) + 1;
		while (at < lines.length && lines[at].trim() === '') {
			at++;
		}
		if (at >= lines.length || !/^\s*[rRuU]?"+\s*$/.test(lines[at])) {
			return;
		}
		do {
			kinds[at++] = 'docstring';
		} while (startsInString[at]);
	});
}

/** Classifies every line. A line with both code and a comment is code. */
export function classifyLines(text: string, languageId: string): LineKind[] {
	const kinds: LineKind[] = ['blank'];
	const startsInString = [false];
	const mark = (kind: LineKind) => {
		const last = kinds.length - 1;
		if (kinds[last] !== 'code') { kinds[last] = kind; }
	};
	let i = 0;
	while (i < text.length) {
		const token = readToken(text, i, languageId);
		if (token) {
			const kind = token.kind === 'comment' ? 'comment' : 'code';
			mark(kind);
			for (; i < token.end; i++) {
				if (text[i] === '\n') {
					kinds.push(kind);
					startsInString.push(token.kind === 'string');
				}
			}
			continue;
		}
		if (text[i] === '\n') {
			kinds.push('blank');
			startsInString.push(false);
		} else if (/\S/.test(text[i])) {
			mark('code');
		}
		i++;
	}
	if (languageId === 'python') {
		markDocstrings(text, kinds, startsInString);
	}
	return kinds;
}

/** Counts the lines in a function's body, leaving out unwanted kinds. */
export function countBodyLines(fn: BodyRange, kinds: LineKind[], options: CountOptions): number {
	return kinds.slice(fn.bodyStart, Math.max(fn.bodyStart, fn.bodyEnd + 1)).filter(kind =>
		(kind !== 'blank' || options.blankLines)
		&& (kind !== 'comment' || options.comments)
		&& (kind !== 'docstring' || options.docstrings)).length;
}

/**
 * Keeps only one branch of each #if, so that branches which each open the same
 * block do not look unbalanced.
 */
function dropInactiveBranches(text: string, masked: string): string {
	const source = text.split('\n');
	const taken: boolean[] = [];
	const active: boolean[] = [];
	return masked.split('\n').map((line, i) => {
		const directive = line.trim() === ''
			? /^\s*#\s*(if|ifdef|ifndef|elif|else|endif)\b\s*(\S*)/.exec(source[i]) : null;
		const top = active.length - 1;
		if (directive?.[1].startsWith('if')) {
			const on = !(directive[1] === 'if' && directive[2] === '0');
			active.push(on);
			taken.push(on);
		} else if (directive?.[1] === 'endif') {
			active.pop();
			taken.pop();
		} else if (directive && top >= 0) {
			active[top] = !taken[top];
			taken[top] = true;
		}
		return active.every(Boolean) ? line : '';
	}).join('\n');
}

/* --------------------------- Brace matching --------------------------- */

function firstBraceError(masked: string): BraceError | undefined {
	const open: number[] = [];
	let line = 0;
	for (const char of masked) {
		if (char === '\n') {
			line++;
		} else if (char === '{') {
			open.push(line);
		} else if (char === '}' && open.pop() === undefined) {
			return { kind: 'extra', line };
		}
	}
	return open.length > 0 ? { kind: 'unclosed', line: open[open.length - 1] } : undefined;
}

/** Finds an unmatched brace, in languages whose blocks are braces. */
export function findBraceError(text: string, languageId: string): BraceError | undefined {
	if (!BRACE_LANGUAGES.has(languageId)) {
		return undefined;
	}
	const masked = maskSource(text, languageId);
	return firstBraceError(PREPROCESSOR_LANGUAGES.has(languageId)
		? dropInactiveBranches(text, masked) : masked);
}

/* ---------------------- Measuring a known function --------------------- */

/** Line on which a Python "def" beginning at or after `line` ends its header. */
function pythonHeaderEnd(lines: string[], line: number, last: number): number {
	let depth = 0;
	for (let i = line; i <= last; i++) {
		for (const char of lines[i]) {
			if ('([{'.includes(char)) { depth++; }
			if (')]}'.includes(char)) { depth--; }
			if (char === ':' && depth === 0) { return i; }
		}
	}
	return line;
}

const PYTHON_DEF = /^\s*(?:async\s+)?def\s+(\w+)/;

/**
 * Finds the body of a function whose full range is already known.
 * `maskedLines` are the lines of the whole masked document.
 */
export function findBody(maskedLines: string[], languageId: string,
						 start: Position, end: Position): BodyRange {
	// Ranges may stop at the start of the following line
	let last = Math.min(end.line, maskedLines.length - 1);
	if (end.character === 0 && last === end.line && last > start.line) {
		last--;
	}
	while (last > start.line && maskedLines[last].trim() === '') {
		last--;
	}

	if (languageId === 'python') {
		let def = start.line;
		while (def < last && !PYTHON_DEF.test(maskedLines[def])) {
			def++;
		}
		return { bodyStart: pythonHeaderEnd(maskedLines, def, last) + 1, bodyEnd: last };
	}

	// The body is the last outermost block: earlier ones belong to the
	// signature (object return types, C++ member initializers)
	let depth = 0;
	let openLine = -1;
	let body: BodyRange | undefined;
	for (let i = start.line; i <= last; i++) {
		const from = i === start.line ? start.character : 0;
		const to = i === end.line ? end.character : maskedLines[i].length;
		for (const char of maskedLines[i].slice(from, to)) {
			if ('([{'.includes(char)) {
				if (char === '{' && depth === 0) { openLine = i; }
				depth++;
			} else if (')]}'.includes(char)) {
				depth--;
				if (char === '}' && depth === 0) { body = { bodyStart: openLine + 1, bodyEnd: i - 1 }; }
			}
		}
	}
	const closing = maskedLines[last].trim();
	if (body !== undefined && !/^end\b/.test(closing)) {
		return body;
	}
	return { bodyStart: start.line + 1, bodyEnd: /^(end\b|\})/.test(closing) ? last - 1 : last };
}

/** Index of the first character outside brackets that satisfies `test`. */
function findOutsideBrackets(text: string, test: (index: number) => boolean): number {
	let depth = 0;
	for (let i = 0; i < text.length; i++) {
		if (depth === 0 && test(i)) { return i; }
		if ('([{'.includes(text[i])) { depth++; }
		if (')]}'.includes(text[i])) { depth--; }
	}
	return -1;
}

/**
 * Whether the masked source of a variable or property declares a function, as
 * in `f = () => ...`, `f: function () ...`, `get f() ...` or a Python property.
 */
export function declaresFunction(masked: string, languageId: string): boolean {
	if (languageId === 'python') {
		return masked.split('\n').some((line, i, all) => PYTHON_DEF.test(line)
			&& all.slice(0, i).every(l => l.trim() === '' || l.trim().startsWith('@')));
	}
	if (!isJavaScriptLike(languageId)) {
		return false;
	}
	if (/^\s*(?:(?:public|private|protected|static|override)\s+)*(?:get|set)\s+[\w$#]+\s*\(/.test(masked)) {
		return true;
	}
	let at = findOutsideBrackets(masked, i => masked[i] === '=' && !'=>'.includes(masked[i + 1])
												&& !/[=!<>]/.test(masked[i - 1] ?? ''));
	if (at < 0) {
		at = findOutsideBrackets(masked, i => masked[i] === ':');
	}
	if (at < 0) {
		return false;
	}
	const value = masked.slice(at + 1).replace(/^\s*(?:async\b\s*)?/, '');
	if (/^(?:function\b|[\w$]+\s*=>)/.test(value)) {
		return true;
	}
	const params = value.search(/\(/);
	if (params < 0 || !/^(?:<[^]*>\s*)?$/.test(value.slice(0, params))) {
		return false;
	}
	let depth = 0;
	for (let i = params; i < value.length; i++) {
		if (value[i] === '(') { depth++; }
		if (value[i] === ')' && --depth === 0) {
			return /^\s*(?:=>|:)/.test(value.slice(i + 1));
		}
	}
	return false;
}

/* ------------------- Finding functions without symbols ------------------ */

function detectPython(text: string): FunctionInfo[] {
	const lines = maskSource(text, 'python').split('\n');
	const found: FunctionInfo[] = [];

	// Lines that continue a bracket or string say nothing through indentation
	const continued: boolean[] = [];
	let depth = 0;
	lines.forEach(line => {
		// Masking starts a line with a single quote only within a string
		continued.push(depth > 0 || line.startsWith('\''));
		for (const char of line) {
			if ('([{'.includes(char)) { depth++; }
			if (')]}'.includes(char)) { depth = Math.max(0, depth - 1); }
		}
	});

	lines.forEach((line, i) => {
		const def = PYTHON_DEF.exec(line);
		if (!def || continued[i]) {
			return;
		}
		const indent = line.search(/\S/);
		const header = pythonHeaderEnd(lines, i, lines.length - 1);
		let end = header;
		for (let j = header + 1; j < lines.length; j++) {
			if (lines[j].trim() === '') { continue; }
			if (!continued[j] && lines[j].search(/\S/) <= indent) { break; }
			end = j;
		}
		found.push({ name: def[1], startLine: i, endLine: end,
					 bodyStart: header + 1, bodyEnd: end });
	});
	return found;
}

const CONTROL_WORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'foreach', 'using',
	'lock', 'fixed', 'synchronized', 'with', 'return', 'try', 'constexpr', 'await', 'when']);
const SPECIFIER_WORDS = new Set(['noexcept', 'throw', '__attribute__', 'decltype', 'alignas',
	'requires', '__declspec']);
const NON_FUNCTION_TAIL = /\b(?:class|struct|union|enum|namespace|interface|record|do|else)\b|[=,:?(]\s*$/;

interface Header {
	name: string;
	offset: number;
}

/** Replaces text with spaces so that offsets are unchanged. */
function blank(text: string, pattern: RegExp): string {
	return text.replace(pattern, match => ' '.repeat(match.length));
}

/** Blanks the contents of completed blocks, such as destructured parameters. */
function flattenBlocks(header: string): string {
	let depth = 0;
	let out = '';
	for (const char of header) {
		if (char === '}' && depth > 0) { depth--; }
		out += depth > 0 ? ' ' : char;
		if (char === '{') { depth++; }
	}
	return out;
}

/** Position of the last "(" that is never closed, or -1. */
function lastOpenParen(text: string): number {
	let depth = 0;
	for (let i = text.length - 1; i >= 0; i--) {
		if (text[i] === ')') { depth++; }
		if (text[i] === '(' && depth-- === 0) { return i; }
	}
	return -1;
}

/** Name of a function value, taken from what it is assigned to. */
function assignedName(text: string): Header {
	const match = /([\w$]+)\s*(?::[^=]*)?[=:]\s*(?:async\b\s*)?(?:function\b|\(|\[|<|[\w$]+\s*=>)/.exec(text);
	return match ? { name: match[1], offset: match.index }
		: { name: '', offset: Math.max(0, text.search(/\S/)) };
}

/** Interprets `text`, which precedes a "{", as a declaration like `f(...)`. */
function parseDeclaration(text: string, languageId: string): Header | undefined {
	if (CPP_LANGUAGES.has(languageId)) {
		text = blank(text, /\btemplate\s*<(?:[^<>]|<[^<>]*>)*>/g);
		// Drop constructor member initializers
		const colon = findOutsideBrackets(text, i => text[i] === ':' && text[i + 1] !== ':'
			&& text[i - 1] !== ':' && /\)[\s\w]*$/.test(text.slice(0, i)));
		if (colon >= 0) { text = text.slice(0, colon); }
	}
	text = blank(text, /@[\w.]+(?:\s*\((?:[^()]|\([^()]*\))*\))?/g);

	let depth = 0;
	let open = 0;
	let result: Header | undefined;
	let tail = '';
	for (let i = 0; i < text.length; i++) {
		if (text[i] === '(' && depth++ === 0) { open = i; }
		if (text[i] !== ')' || --depth !== 0) { continue; }
		const before = text.slice(0, open);
		const word = /(operator\s*(?:\(\s*\)|[^\s\w(]+)|~?[\w$#]+)\s*(?:<(?:[^<>]|<[^<>]*>)*>)?\s*$/.exec(before);
		if (word && SPECIFIER_WORDS.has(word[1])) { continue; }
		tail = text.slice(i + 1);
		result = word && !CONTROL_WORDS.has(word[1]) && !/\bnew\s+[\w.\s]*$/.test(before.slice(0, word.index + 1))
			? { name: word[1], offset: word.index } : undefined;
	}
	if (!result || NON_FUNCTION_TAIL.test(tail)
		|| (isJavaScriptLike(languageId) && !/^\s*(?::[^]*)?$/.test(tail))) {
		return undefined;
	}
	return result;
}

/** Decides whether the text before a "{" introduces a function body. */
function parseHeader(raw: string, languageId: string, insideCode: boolean): Header | undefined {
	const flat = flattenBlocks(raw);

	if (KEYWORD_LANGUAGES.has(languageId)) {
		const matches = [...flat.matchAll(/\b(?:func|fn|function)\b\s*&?\s*(?:\([^()]*\)\s*(?=\w+\s*[(\[]))?(\w+)?/g)];
		const match = matches.pop();
		if (!match || /(?:\b(?:struct|interface)|=)\s*$/.test(flat)) { return undefined; }
		return { name: match[1] ?? '', offset: match.index as number };
	}

	const base = lastOpenParen(flat) + 1;
	const text = flat.slice(base);
	const shift = (header: Header | undefined) =>
		header && { name: header.name, offset: header.offset + base };

	const arrow = languageId === 'java' ? /->\s*$/ : /=>\s*$/;
	if (arrow.test(text) && !/\b(?:case\b[^]*|default\s*)->\s*$/.test(text)) {
		return shift(assignedName(text));
	}
	if (isJavaScriptLike(languageId)) {
		// Inside brackets, the keyword belongs to a callback that has ended
		const at = findOutsideBrackets(text, i => /^\bfunction\b/.test(text.slice(i, i + 9))
			&& !/[\w$.]/.test(text[i - 1] ?? ''));
		if (at >= 0) {
			const name = /^function\s*\*?\s*([\w$]+)/.exec(text.slice(at))?.[1];
			return shift(name ? { name, offset: at } : assignedName(text));
		}
	}
	if (CPP_LANGUAGES.has(languageId)
		&& /(?:^|[=(,\s])\[[^[\]]*\]\s*\((?:[^()]|\([^()]*\))*\)\s*(?:mutable\b|noexcept\b|\s)*(?:->[^]*)?$/.test(text)) {
		return shift(assignedName(text));
	}
	// Calls such as LIST_FOREACH(...) { } resemble declarations inside a body
	if (base > 0 || (insideCode && !isJavaScriptLike(languageId))) {
		return undefined;
	}
	return parseDeclaration(text, languageId);
}

/** Whether a "{" is part of a signature, with the body still to come. */
function isWithinSignature(header: string, languageId: string): boolean {
	if (CPP_LANGUAGES.has(languageId)) {
		// Foo() : member{1} { ... }
		return /\)\s*(?:noexcept\s*)?:(?!:)[^;]*[\w>]\s*$/.test(header);
	}
	// f(): { a: number } { ... }
	return isJavaScriptLike(languageId) && /\)\s*:\s*$/.test(header) && !/\bcase\b|\?/.test(header);
}

interface Block {
	fn?: Header;
	line: number;
	isCode: boolean;
	headerStart: number;
	parenDepth: number;
	resumesHeader: boolean;
}

const MAX_HEADER = 5000;

function detectBraces(text: string, languageId: string): FunctionInfo[] {
	let masked = maskSource(text, languageId);
	if (PREPROCESSOR_LANGUAGES.has(languageId) && firstBraceError(masked)) {
		masked = dropInactiveBranches(text, masked);
	}
	const found: FunctionInfo[] = [];
	const stack: Block[] = [];
	let line = 0;
	let parenDepth = 0;
	let headerStart = 0;

	const open = (i: number) => {
		const from = Math.max(headerStart, i - MAX_HEADER);
		const raw = masked.slice(from, i);
		const insideCode = stack[stack.length - 1]?.isCode ?? false;
		const signature = parenDepth === 0 && isWithinSignature(flattenBlocks(raw), languageId);
		const header = signature ? undefined : parseHeader(raw, languageId, insideCode);
		const fn = header && {
			name: header.name,
			// Convert the offset within the header to a line number
			offset: line - (raw.slice(header.offset).split('\n').length - 1)
		};
		const isType = /\b(?:new|class|struct|interface|enum|record)\b/.test(raw);
		stack.push({ fn, line, isCode: !!fn || (insideCode && !isType), headerStart, parenDepth,
					 resumesHeader: signature || parenDepth > 0 });
		parenDepth = 0;
		headerStart = i + 1;
	};

	const close = (i: number) => {
		const block = stack.pop();
		headerStart = block?.resumesHeader ? block.headerStart : i + 1;
		parenDepth = block?.parenDepth ?? 0;
		if (block?.fn) {
			found.push({ name: block.fn.name, startLine: block.fn.offset, endLine: line,
						 bodyStart: block.line + 1, bodyEnd: line - 1 });
		}
	};

	for (let i = 0; i < masked.length; i++) {
		const char = masked[i];
		if (char === '{') {
			open(i);
		} else if (char === '}') {
			close(i);
		} else if (char === '(') {
			parenDepth++;
		} else if (char === ')') {
			parenDepth = Math.max(0, parenDepth - 1);
		} else if (parenDepth === 0 && (char === ';' || (char === '\n' && languageId === 'go'))) {
			headerStart = i + 1;
		}
		if (char === '\n') { line++; }
	}
	return found.sort((a, b) => a.startLine - b.startLine);
}

/**
 * Finds functions from the text alone. Returns undefined if the language is
 * not one this can handle, which is different from finding no functions.
 */
export function detectFromText(text: string, languageId: string): FunctionInfo[] | undefined {
	if (languageId === 'python') {
		return detectPython(text);
	}
	return BRACE_LANGUAGES.has(languageId) ? detectBraces(text, languageId) : undefined;
}

/* ------------------------------ Settings ------------------------------ */

/** Parses a limit typed by the user; undefined unless a positive integer. */
export function parseLimit(value: string): number | undefined {
	const number = /^\d+$/.test(value.trim()) ? Number(value) : 0;
	return number >= 1 && Number.isSafeInteger(number) ? number : undefined;
}

/** Number of lines in copied text; a final line break does not add a line. */
export function countTextLines(text: string): number {
	return text === '' ? 0 : text.replace(/\r?\n$/, '').split('\n').length;
}

/** Number of distinct lines covered by the non-empty selections. */
export function countSelectedLines(selections: readonly { start: Position; end: Position }[]): number {
	let total = 0;
	let counted = -1;
	for (const { start, end } of [...selections].sort((a, b) => a.start.line - b.start.line)) {
		if (start.line === end.line && start.character === end.character) {
			continue;
		}
		// A selection ending before a line's first character excludes that line
		const last = end.character === 0 ? end.line - 1 : end.line;
		total += Math.max(0, last - Math.max(start.line, counted + 1) + 1);
		counted = Math.max(counted, last);
	}
	return total;
}
