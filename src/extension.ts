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
import {
	FunctionInfo, countBodyLines, countSelectedLines, countTextLines, declaresFunction, detectFromText,
	findBraceError, hasFallback, maskSource, parseLimit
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
													   setFunctionLengthLimit));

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

// Fetch the function length limit, ignoring invalid values in settings
function getLimit(): number {
	const limit = vscode.workspace.getConfiguration('under30')
								  .get<number>('functionLengthLimit');
	return typeof limit === 'number' && limit >= 1 ? Math.floor(limit) : DEFAULT_LIMIT;
}

async function checkFunctionLength(): Promise<void> {
	// Fetch the active document; if no editor is active, do nothing
	const document = vscode.window.activeTextEditor?.document;
	if (!document) {
		return;
	}

	const limit = getLimit();
	const braceError = findBraceError(document.getText(), document.languageId);
	if (braceError) {
		// Function boundaries can't be trusted until the braces match
		const line = braceError.line + 1;
		vscode.window.showWarningMessage(braceError.kind === 'extra'
			? `Extra closing brace at line ${line}. Function lengths were not checked.`
			: `Unclosed brace opened at line ${line}. Function lengths were not checked.`);
		return;
	}

	const functions = await findFunctions(document);
	if (!functions) {
		vscode.window.showWarningMessage(`Could not check function lengths: no function information `
			+ `is available for this file (${document.languageId}). Installing a language extension `
			+ `for it may help. If you just opened the file, try again in a moment.`);
		return;
	}
	if (functions.length === 0) {
		vscode.window.showInformationMessage('No functions were detected in this file.');
		return;
	}

	const tooLong = functions.filter(fn => fn.bodyLines > limit);
	for (const fn of tooLong) {
		vscode.window.showWarningMessage(`Function ${fn.name ? `"${fn.name}" ` : ''}from line `
			+ `${fn.startLine + 1} to line ${fn.endLine + 1} exceeds ${limit} lines `
			+ `(${fn.bodyLines} in body).`);
	}
	if (tooLong.length === 0) {
		vscode.window.showInformationMessage(`No functions exceed ${limit} lines in this file!`);
	}
}

// Find functions using the language's own symbols, or else the text itself.
// Returns undefined if neither is possible.
async function findFunctions(document: vscode.TextDocument): Promise<FunctionInfo[] | undefined> {
	const symbols = await fetchSymbols(document);
	const { functions, unusable } = functionsFromSymbols(document, symbols);
	if (functions.length > 0) {
		return functions;
	}
	if (hasFallback(document.languageId)) {
		return detectFromText(document.getText(), document.languageId);
	}
	return symbols.length > 0 && !unusable ? functions : undefined;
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

function functionsFromSymbols(document: vscode.TextDocument, symbols: AnySymbol[]) {
	const { languageId } = document;
	const maskedLines = maskSource(document.getText(), languageId).split('\n');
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
				const bodyLines = countBodyLines(maskedLines, languageId, range.start, range.end);
				// Two extensions may describe the same function
				functions.set(`${name.start.line}:${range.end.line}:${bodyLines}`, {
					name: symbol.name, startLine: name.start.line, endLine: range.end.line, bodyLines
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

async function setFunctionLengthLimit(): Promise<void> {
	const value = await vscode.window.showInputBox({
		prompt: "Set the maximum number of lines a function can have",
		value: String(getLimit()),
		validateInput: text => parseLimit(text) === undefined
			? "Please enter a positive whole number" : null
	});
	const limit = value === undefined ? undefined : parseLimit(value);
	if (limit === undefined) {
		return;
	}

	try {
		await vscode.workspace.getConfiguration('under30')
			.update('functionLengthLimit', limit, vscode.ConfigurationTarget.Global);
	} catch (error) {
		vscode.window.showErrorMessage(`Could not save the function length limit: ${error}`);
		return;
	}

	// Workspace settings take priority over the user setting just saved
	const effective = getLimit();
	if (effective === limit) {
		vscode.window.showInformationMessage(`Function length limit set to ${limit} lines.`);
	} else {
		vscode.window.showWarningMessage(`Function length limit saved as ${limit} lines, but this `
			+ `workspace's settings override it with ${effective}.`);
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
