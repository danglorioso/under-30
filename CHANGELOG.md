# Change Log

All notable changes to the "under30" extension:

### [1.2.0] - 2026-12-30

## Added
- Function detection based on language symbols, which supports Python and other languages without curly braces.
- Built-in detection for common languages when no language extension is installed.
- Editor and Problems panel warnings that update as you type (`under30.editorWarnings`).
- Function length limits for individual languages, and the command `under30.setLanguageFunctionLengthLimit` to set them.
- Settings to leave blank lines, comments and Python docstrings out of function length.
- New command `under30.countTerminalLines` to count the lines selected in the integrated terminal.
- Function names and lengths in warnings.

## Changed
- Checking a file shows one notification for all long functions, with a button to go to them.
- The extension starts with VS Code, so the selected line count works in any file right away.
- Updated the README to cover the new features, supported languages and known issues.

## Fixed
- Classes, structs and other blocks are no longer reported as functions.
- Braces in strings, characters and comments no longer cause errors.
- Files that cannot be checked are no longer reported as having no long functions.
- Selected line count with multiple selections, or when a selection ends at the start of a line.
- The function length limit accepts only positive whole numbers, and its prompt shows the current limit.
- A message now explains when a workspace or language setting overrides the limit.

### [1.1.1] - 2025-01-13

Updated documentation for clarity.

### [1.1.0] - 2024-07-29

## Added
- New command `under30.setFunctionLengthLimit` to allow users to dynamically change the function length limit.
- Updated extension to check function lengths based on the user-defined limit.

### [1.0.3] - 2024-06-05

Updated documentation and corrections for under-30 VSCode Extension.

### [1.0.2] - 2024-06-06

Updated documentation and corrections for under-30 VSCode Extension.

### [1.0.0] - 2024-06-05

Initial release of under-30 VSCode Extension.
