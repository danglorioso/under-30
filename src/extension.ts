/**************************************************************
 *
 *                     extension.ts
 *
 *            Project: Under 30 VSCode Extension
 *             Author: Dan Glorioso
 *            Created: 05/13/2024
 *           Modified: 06/24/2024
 * 	          Version: 1.0.4
 *
 *     Summary: A Microsoft Visual Studio Code extension that provides a status
 * 			    bar item that displays the number of lines selected in the 
 *              active text editor. This extension also detects functions
 * 	            that exceed a set number of lines in length, as well as formatting
 * 				errors in functions like unclosed or unmatched braces.
 * 
 *  Acknowledgements: This extension is based on the "statusbar-sample" example
 * 			    provided by Microsoft's Visual Studio Code documentation:
 *              https://github.com/microsoft/vscode-extension-samples/tree/
 *              209ce0e81bdf23adb84e4a913f1082fa116e26f9/statusbar-sample. 
 *
 **************************************************************/

// The module 'vscode' contains the VS Code extensibility API
import * as vscode from 'vscode';
import { EditorWarnings } from './warnings';
import {
	FunctionInfo, classifyLines, countBodyLines, countSelectedLines, countTextLines,
	declaresFunction, detectFromText, findBody, findBraceError, hasFallback, maskSource, parseLimit
} from './detect';

const DEFAULT_LIMIT = 30;

// Status bar item declaration
let lineStatusBarItem: vscode.StatusBarItem;

export function activate({ subscriptions }: vscode.ExtensionContext) {

	// Declare command to check function length
	const checkCommandId = 'under30.checkfunctionlength';
	subscriptions.push(vscode.commands.registerCommand(checkCommandId, checkFunctionLength));

	// Declare command to set function length limit
	subscriptions.push(vscode.commands.registerCommand('under30.setFunctionLengthLimit',
													   () => setFunctionLengthLimit(false)));
	subscriptions.push(vscode.commands.registerCommand('under30.setLanguageFunctionLengthLimit',
													   () => setFunctionLengthLimit(true)));

	// Mark functions that are too long in the editor and Problems panel
	subscriptions.push(new EditorWarnings(findLongFunctions));

	// Declare command to count the lines selected in the terminal
	subscriptions.push(vscode.commands.registerCommand('under30.countTerminalLines',
													   countTerminalLines));

	// Create a status bar item that checks the active file when clicked
	lineStatusBarItem = vscode.window.createStatusBarItem
										(vscode.StatusBarAlignment.Right, 100);
	lineStatusBarItem.command = checkCommandId;
	subscriptions.push(lineStatusBarItem);

	// Register some listener that make sure the status bar 
	// items are always up-to-date
	subscriptions.push(vscode.window.onDidChangeActiveTextEditor
														(updateStatusBarItem));
	subscriptions.push(vscode.window.onDidChangeTextEditorSelection
					 									(updateStatusBarItem));

	// Update status bar item once at start
	updateStatusBarItem();
}

// Fetch the function length limit, ignoring invalid values in settings.
// The limit may differ by language if a document or language is given.
function getLimit(scope?: vscode.ConfigurationScope): number {
	const limit = vscode.workspace.getConfiguration('under30', scope)
								  .get<number>('functionLengthLimit');
	return typeof limit === 'number' && limit >= 1 ? Math.floor(limit) : DEFAULT_LIMIT;
}

export interface LongFunction extends FunctionInfo {
	lines: number;
	limit: number;
}

export type CheckResult = { status: 'braces', message: string } | { status: 'unavailable' }
	| { status: 'checked', fromSymbols: boolean, total: number, long: LongFunction[] };

async function findLongFunctions(document: vscode.TextDocument): Promise<CheckResult> {
	const text = document.getText();
	const { languageId } = document;
	const braceError = findBraceError(text, languageId);
	if (braceError) {
		// Function boundaries can't be trusted until the braces match
		const line = braceError.line + 1;
		return { status: 'braces', message: braceError.kind === 'extra'
			? `Extra closing brace at line ${line}. Function lengths were not checked.`
			: `Unclosed brace opened at line ${line}. Function lengths were not checked.` };
	}

	const found = await findFunctions(document, text);
	if (!found) {
		return { status: 'unavailable' };
	}
	const config = vscode.workspace.getConfiguration('under30', document);
	const options = {
		blankLines: config.get<boolean>('countBlankLines', true),
		comments: config.get<boolean>('countComments', true),
		docstrings: config.get<boolean>('countDocstrings', true)
	};
	const limit = getLimit(document);
	const kinds = classifyLines(text, languageId);
	return {
		status: 'checked',
		fromSymbols: found.fromSymbols,
		total: found.functions.length,
		long: found.functions
			.map(fn => ({ ...fn, limit, lines: countBodyLines(fn, kinds, options) }))
			.filter(fn => fn.lines > limit)
	};
}

async function checkFunctionLength(): Promise<void> {
	// Fetch the active document; if no editor is active, do nothing
	const document = vscode.window.activeTextEditor?.document;
	if (!document) {
		return;
	}

	const result = await findLongFunctions(document);
	if (result.status === 'braces') {
		vscode.window.showWarningMessage(result.message);
	} else if (result.status === 'unavailable') {
		vscode.window.showWarningMessage(`Could not check function lengths: no function information `
			+ `is available for this file (${document.languageId}). Installing a language extension `
			+ `for it may help. If you just opened the file, try again in a moment.`);
	} else if (result.total === 0) {
		vscode.window.showInformationMessage('No functions were detected in this file.');
	} else if (result.long.length === 0) {
		vscode.window.showInformationMessage(
			`No functions exceed ${getLimit(document)} lines in this file!`);
	} else {
		await showLongFunctions(document, result.long);
	}
}

const MAX_LISTED = 5;

// Summarize every long function in a single notification
async function showLongFunctions(document: vscode.TextDocument,
								 long: LongFunction[]): Promise<void> {
	const listed = long.slice(0, MAX_LISTED).map(fn => `${fn.name ? `"${fn.name}"` : 'unnamed function'} `
		+ `(line ${fn.startLine + 1} to line ${fn.endLine + 1}, ${fn.lines} lines)`);
	if (long.length > MAX_LISTED) {
		listed.push(`and ${long.length - MAX_LISTED} more`);
	}
	const message = `${long.length} ${long.length === 1 ? 'function exceeds' : 'functions exceed'} `
		+ `${long[0].limit} lines: ${listed.join(', ')}.`;

	const goTo = 'Go to Function';
	const choice = await vscode.window.showWarningMessage(message, goTo);
	if (choice === goTo) {
		await goToFunction(document, long);
	}
}

// Jump to a long function, asking which one if there are several
async function goToFunction(document: vscode.TextDocument, long: LongFunction[]): Promise<void> {
	const pick = long.length === 1 ? { fn: long[0] } : await vscode.window.showQuickPick(
		long.map(fn => ({ label: fn.name || 'unnamed function',
						  description: `line ${fn.startLine + 1}, ${fn.lines} lines`, fn })),
		{ placeHolder: 'Select a function to go to' });
	if (pick) {
		const position = new vscode.Position(pick.fn.startLine, 0);
		await vscode.window.showTextDocument(document,
			{ selection: new vscode.Range(position, position) });
	}
}

// Find functions using the language's own symbols, or else the text itself.
// Returns undefined if neither is possible.
async function findFunctions(document: vscode.TextDocument, text: string):
						Promise<{ functions: FunctionInfo[], fromSymbols: boolean } | undefined> {
	const symbols = await fetchSymbols(document);
	const { functions, unusable } = functionsFromSymbols(document, text, symbols);
	if (functions.length > 0) {
		return { functions, fromSymbols: true };
	}
	if (hasFallback(document.languageId)) {
		return { functions: detectFromText(text, document.languageId) ?? [], fromSymbols: false };
	}
	return symbols.length > 0 && !unusable ? { functions, fromSymbols: true } : undefined;
}

type AnySymbol = vscode.DocumentSymbol | vscode.SymbolInformation;

async function fetchSymbols(document: vscode.TextDocument): Promise<AnySymbol[]> {
	try {
		return await vscode.commands.executeCommand<AnySymbol[] | undefined>(
			'vscode.executeDocumentSymbolProvider', document.uri) ?? [];
	} catch {
		// A failing language extension is the same as not having one
		return [];
	}
}

function functionsFromSymbols(document: vscode.TextDocument, text: string, symbols: AnySymbol[]) {
	const { languageId } = document;
	const maskedLines = maskSource(text, languageId).split('\n');
	const functions = new Map<string, FunctionInfo>();
	let unusable = false;

	const visit = (symbol: AnySymbol) => {
		const range = 'range' in symbol ? symbol.range : symbol.location.range;
		const name = 'selectionRange' in symbol ? symbol.selectionRange : range;
		if (isFunction(symbol.kind, range, maskedLines, languageId)) {
			if (document.getText(range).trim() === symbol.name) {
				// Some extensions give only the position of the name
				unusable = true;
			} else {
				const body = findBody(maskedLines, languageId, range.start, range.end);
				// Two extensions may describe the same function
				functions.set(`${name.start.line}:${range.end.line}:${body.bodyStart}`, {
					name: symbol.name, startLine: name.start.line, endLine: range.end.line, ...body
				});
			}
		}
		if ('children' in symbol) {
			symbol.children.forEach(visit);
		}
	};
	symbols.forEach(visit);
	return { functions: [...functions.values()], unusable };
}

function isFunction(kind: vscode.SymbolKind, range: vscode.Range,
					maskedLines: string[], languageId: string): boolean {
	switch (kind) {
		case vscode.SymbolKind.Function:
		case vscode.SymbolKind.Method:
		case vscode.SymbolKind.Constructor:
		case vscode.SymbolKind.Operator:
			return true;
		case vscode.SymbolKind.Variable:
		case vscode.SymbolKind.Constant:
		case vscode.SymbolKind.Property:
		case vscode.SymbolKind.Field: {
			// These may hold a function, such as "const f = () => { ... }"
			const lines = maskedLines.slice(range.start.line, range.end.line + 1);
			lines[lines.length - 1] = lines[lines.length - 1].slice(0, range.end.character);
			lines[0] = lines[0].slice(range.start.character);
			return declaresFunction(lines.join('\n'), languageId);
		}
		default:
			return false;
	}
}

// Set the limit for all languages, or only for the active file's language
async function setFunctionLengthLimit(forLanguage: boolean): Promise<void> {
	const document = vscode.window.activeTextEditor?.document;
	if (forLanguage && !document) {
		vscode.window.showInformationMessage('Open a file in the language you want to set a limit for.');
		return;
	}
	const scope = forLanguage && document ? { languageId: document.languageId } : undefined;
	const target = scope ? ` for ${scope.languageId}` : '';

	const value = await vscode.window.showInputBox({
		prompt: `Set the maximum number of lines a function can have${target}`,
		value: String(getLimit(scope)),
		validateInput: text => parseLimit(text) === undefined
			? "Please enter a positive whole number" : null
	});
	const limit = value === undefined ? undefined : parseLimit(value);
	if (limit === undefined) {
		return;
	}

	try {
		await vscode.workspace.getConfiguration('under30', scope).update('functionLengthLimit',
			limit, vscode.ConfigurationTarget.Global, forLanguage);
	} catch (error) {
		vscode.window.showErrorMessage(`Could not save the function length limit: ${error}`);
		return;
	}

	// Workspace and language settings take priority over the one just saved
	const effective = getLimit(document);
	if (effective === limit) {
		vscode.window.showInformationMessage(`Function length limit${target} set to ${limit} lines.`);
	} else {
		vscode.window.showWarningMessage(`Function length limit${target} saved as ${limit} lines, but a `
			+ `workspace or language setting overrides it with ${effective} for the current file.`);
	}
}

// Extensions cannot read the terminal's selection directly, so copy it and
// then put back the text that was on the clipboard
async function countTerminalLines(): Promise<void> {
	const clipboard = vscode.env.clipboard;
	const previous = await clipboard.readText();
	const placeholder = `under30-${Date.now()}`;
	let selected: string;
	try {
		// If the placeholder is still there afterwards, nothing was selected
		await clipboard.writeText(placeholder);
		await vscode.commands.executeCommand('workbench.action.terminal.copySelection');
		selected = await clipboard.readText();
	} finally {
		await clipboard.writeText(previous);
	}

	if (selected === placeholder || selected === '') {
		vscode.window.showInformationMessage('No text is selected in the terminal.');
		return;
	}
	const n = countTextLines(selected);
	vscode.window.showInformationMessage(`${n} ${n === 1 ? 'line' : 'lines'} selected in the terminal.`);
}

function updateStatusBarItem(): void {

	// Fetch number of selected lines from active editor window
	const n = countSelectedLines(vscode.window.activeTextEditor?.selections ?? []);

	// Only display number of selected lines if greater than 1
	if (n > 1) {
		lineStatusBarItem.text = `$(list-selection) ${n} lines selected`;
		lineStatusBarItem.show();
	} else {
		lineStatusBarItem.hide();
	}
}
