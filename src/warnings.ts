/**************************************************************
 *
 *                     warnings.ts
 *
 *            Project: Under 30 VSCode Extension
 *
 *     Summary: Keeps editor squiggles and Problems panel entries up to date
 *              for functions that exceed the length limit.
 *
 **************************************************************/

import * as vscode from 'vscode';
import type { CheckResult, LongFunction } from './extension';

// Wait for a pause in typing before checking
const EDIT_DELAY = 500;
// Language extensions can take a while to start, so look for symbols again
const RETRY_DELAYS = [2000, 5000, 15000];
const MAX_LINES = 20000;
const SCHEMES = new Set(['file', 'untitled', 'vscode-vfs', 'vscode-notebook-cell']);

export class EditorWarnings implements vscode.Disposable {
	private readonly collection = vscode.languages.createDiagnosticCollection('under30');
	private readonly timers = new Map<string, NodeJS.Timeout>();
	// Version of each open document that was last checked
	private readonly checked = new Map<string, number>();
	private readonly disposables: vscode.Disposable[] = [this.collection];

	constructor(private readonly check: (document: vscode.TextDocument) => Promise<CheckResult>) {
		this.disposables.push(
			vscode.window.onDidChangeVisibleTextEditors(() => this.checkVisible()),
			// Changing a file's language closes and reopens its document
			vscode.workspace.onDidOpenTextDocument(document => {
				if (this.isVisible(document)) { this.schedule(document, 0); }
			}),
			vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
				if (contentChanges.length > 0 && (this.isVisible(document) || this.checked.has(key(document)))) {
					this.schedule(document, EDIT_DELAY);
				}
			}),
			vscode.workspace.onDidCloseTextDocument(document => this.forget(document)),
			vscode.workspace.onDidChangeConfiguration(event => {
				if (event.affectsConfiguration('under30')) { this.recheckAll(); }
			})
		);
		this.checkVisible();
	}

	dispose(): void {
		this.timers.forEach(timer => clearTimeout(timer));
		this.timers.clear();
		this.disposables.forEach(disposable => disposable.dispose());
	}

	private isVisible(document: vscode.TextDocument): boolean {
		return vscode.window.visibleTextEditors.some(editor => editor.document === document);
	}

	private checkVisible(): void {
		for (const { document } of vscode.window.visibleTextEditors) {
			if (this.checked.get(key(document)) !== document.version && !this.timers.has(key(document))) {
				this.schedule(document, 0);
			}
		}
	}

	private recheckAll(): void {
		for (const document of vscode.workspace.textDocuments) {
			if (this.checked.has(key(document)) || this.isVisible(document)) {
				this.schedule(document, 0);
			}
		}
	}

	private forget(document: vscode.TextDocument): void {
		clearTimeout(this.timers.get(key(document)));
		this.timers.delete(key(document));
		this.checked.delete(key(document));
		this.collection.delete(document.uri);
	}

	/** Checks a document after a delay, replacing any check already waiting. */
	private schedule(document: vscode.TextDocument, delay: number, attempt = 0): void {
		if (!SCHEMES.has(document.uri.scheme)) {
			return;
		}
		clearTimeout(this.timers.get(key(document)));
		this.timers.set(key(document), setTimeout(() => {
			this.timers.delete(key(document));
			void this.update(document, attempt);
		}, delay));
	}

	private async update(document: vscode.TextDocument, attempt: number): Promise<void> {
		const severity = getSeverity(document);
		const { version } = document;
		this.checked.set(key(document), version);
		if (severity === undefined || document.lineCount > MAX_LINES) {
			this.collection.delete(document.uri);
			return;
		}

		const result = await this.check(document);
		// Skip if closed, edited or due for another check in the meantime
		if (document.isClosed || document.version !== version || this.timers.has(key(document))) {
			return;
		}
		// Braces are often unmatched while typing, so keep the last warnings
		if (result.status !== 'braces') {
			const long = result.status === 'checked' ? result.long : [];
			this.collection.set(document.uri, long.map(fn => toDiagnostic(document, fn, severity)));
		}
		if ((result.status === 'unavailable' || (result.status === 'checked' && !result.fromSymbols))
			&& attempt < RETRY_DELAYS.length) {
			this.schedule(document, RETRY_DELAYS[attempt], attempt + 1);
		}
	}
}

function key(document: vscode.TextDocument): string {
	return document.uri.toString();
}

function getSeverity(document: vscode.TextDocument): vscode.DiagnosticSeverity | undefined {
	switch (vscode.workspace.getConfiguration('under30', document).get<string>('editorWarnings')) {
		case 'off': return undefined;
		case 'information': return vscode.DiagnosticSeverity.Information;
		default: return vscode.DiagnosticSeverity.Warning;
	}
}

function toDiagnostic(document: vscode.TextDocument, fn: LongFunction,
					  severity: vscode.DiagnosticSeverity): vscode.Diagnostic {
	// Underline the name if it appears on the line, or else the whole line.
	// Some language extensions add parameters or a prefix to the name.
	const line = document.lineAt(fn.startLine);
	const name = /[~\w$]+(?=\s*(?:\(|$))/.exec(fn.name.replace(/^\(\w+\)\s*/, ''))?.[0] ?? '';
	const at = name ? line.text.indexOf(name) : -1;
	const range = at >= 0
		? new vscode.Range(line.lineNumber, at, line.lineNumber, at + name.length)
		: new vscode.Range(line.lineNumber, line.firstNonWhitespaceCharacterIndex,
						   line.lineNumber, line.text.length);
	const diagnostic = new vscode.Diagnostic(range, `Function ${fn.name ? `"${fn.name}" ` : ''}`
		+ `has ${fn.lines} lines, which exceeds the limit of ${fn.limit}.`, severity);
	diagnostic.source = 'Under 30';
	return diagnostic;
}
