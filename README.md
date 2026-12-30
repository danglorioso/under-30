# Under 30 README

**Under 30** is a Microsoft Visual Studio Code extension that enhances your 
coding workflow by displaying the number of selected lines in the status bar 
and detecting functions that exceed a specified number of lines. By default, 
this limit is set to 30 lines but may be modified using the extension's 
commands. It also identifies formatting errors, such as unclosed or unmatched 
braces, to ensure your code remains clean and adheres to stylistic guidelines.

This extension was originially developed to comply with the Tufts University CS Department's
stylistic policy of writing functions no longer than 30 lines.

## Features

**Under-30** isn't just another line counter--it offers a suite of features designed
to efficiently and comprehensively evaluate the functional formatting of your program.

- **Real-Time Updates**: The number of selected lines is dynamically displayed in 
the status bar whenever text is selected, regardless of the coding language or 
document type.
- **Accurate Function Detection**: Functions, methods and constructors are found
using the same language information that powers VS Code's Outline view, so
languages without curly braces, such as Python, are supported. See
[Supported Languages](#supported-languages).
- **Customizable Function Length Limit**: Users can set their own function length 
limit through a command, allowing flexibility for different coding standards or preferences.
- **Lightweight and Efficient**: Designed to have minimal impact on the performance
of VS Code.

### Line Selection Display
- At its most basic level, select a range of lines in the editor to see the 
number of selected lines displayed in the status bar item at the lower right corner.
  
  ![Select text across lines in the editor to display the number of selected lines in the status bar.](https://raw.githubusercontent.com/danglorioso/under-30/main/images/line-selection.gif)

### Terminal Line Count
- Select text in the integrated terminal, then right-click and choose "Count Lines 
Selected in Terminal", or run it from the Command Palette. VS Code does not let 
extensions follow the terminal selection live, so this count is on demand. 
- The command briefly uses the clipboard and then restores its text. Other clipboard 
contents, such as a copied image, are not restored.

### Warnings as You Type
- Functions that exceed the limit are underlined in the editor and listed in the 
Problems panel, and these warnings update as you edit. Use the setting 
`under30.editorWarnings` to make them less prominent or turn them off. Files over
20,000 lines are only checked when you run the command below.

### Function Length Check
- The extension scans all functions in the current active editor and raise 
warnings if any function exceeds the specified line limit (default is 30 lines).
- Click the status bar item in the lower right corner to initiate the scan 
after selecting a range of lines.

  ![Click the status bar to check that the length of every function in the file does not exceed the specified limit.](https://raw.githubusercontent.com/danglorioso/under-30/main/images/exceeds-30.png)

- If no functions exceed the specified line limit, a success message is displayed.

  ![Click the status bar to check that the length of every function in the file does not exceed the specified limit.](https://raw.githubusercontent.com/danglorioso/under-30/main/images/status-bar-click.gif)

- Alternatively, run the command "Check Function Length of All Functions in 
This File" from the Command Palette to start the scan.

  ![Run the command "Check Function Length of All Functions in This File" from the Command Palette.](https://raw.githubusercontent.com/danglorioso/under-30/main/images/command-palette.png)

  ![Run the command "Check Function Length of All Functions in This File" from the Command Palette.](https://raw.githubusercontent.com/danglorioso/under-30/main/images/command.gif)

- Success or warning notifications are displayed in the lower right corner 
and in the Notifications window. If functions exceed the specified line limit, the 
warning includes the name, length, and start and end line numbers of the offending 
functions, and a button to go to them.

- A function's length is the number of lines in its body. Blank lines, comments and
docstrings count by default, but [settings](#extension-settings) can leave them out. The signature and the lines containing the outer braces (or a
closing `end`) are not counted. A nested function is checked separately and also 
counts toward the function that contains it.

### Set Function Length Limit
- Dynamically set the function length limit by running the command 
"Set Function Length Limit" from the Command Palette. Any positive integer may be inputted.
If the workspace has its own limit in its settings, that limit takes priority.

  ![Set the function length limit dynamically from the Command Palette.](https://raw.githubusercontent.com/danglorioso/under-30/main/images/set-limit.gif)

- To use a different limit for one language, open a file in that language and run 
"Set Function Length Limit for This Language".

### Error Checking for Unclosed Functions
- In the languages with built-in detection that use curly braces (listed below), 
the extension checks for uneven braces, alerting if any unclosed or 
extra braces are present, which also prevent the function length check from completing.

  ![Error for missing closing brace.](https://raw.githubusercontent.com/danglorioso/under-30/main/images/missing-closing-brace.png)
  
  ![Error for missing opening brace.](https://raw.githubusercontent.com/danglorioso/under-30/main/images/missing-opening-brace.png)

## Supported Languages

Function lengths can be checked in any language whose VS Code extension lists
functions in the Outline view. JavaScript and TypeScript work out of the box.

If no such extension is installed, **Under 30** uses its own detection for 
Python, C, C++, C#, Java, JavaScript, TypeScript, Go, Rust and PHP. This covers 
common code styles but is less precise. For any other language, a message 
explains that the file could not be checked.

## Requirements

Requires VS Code version 1.73.0 or greater.

## Extension Settings

**Under 30** extension provides the following settings to allow customization:

- **Function Length Limit**: Users can set the maximum number of lines allowed for functions. The default limit is 30 lines. This can be customized by using the command `Set Function Length Limit` or through the VS Code settings.

- **Editor Warnings** (`under30.editorWarnings`): `warning` (default), `information` or `off`.
- **Count Blank Lines** (`under30.countBlankLines`): on by default.
- **Count Comments** (`under30.countComments`): on by default. When off, lines containing only a comment are not counted. Recognizes comments written with `//`, `/* */`, `#` or `--` in common languages.
- **Count Docstrings** (`under30.countDocstrings`): on by default. Applies to Python.

Every setting can also be set for a single language in `settings.json`:

```json
"[python]": {
    "under30.functionLengthLimit": 50,
    "under30.countDocstrings": false
}
```

To set the function length limit via the command palette:

1. Open the command palette (`Ctrl+Shift+P` or `Cmd+Shift+P`).
2. Search for and select `Set Function Length Limit`.
3. Enter a positive integer for the desired function line limit.

Alternatively, you can set the function length limit through the settings:

1. Go to `File > Preferences > Settings` (or `Code > Preferences > Settings`).
2. Search for `under30.functionLengthLimit`.
3. Enter the desired line limit for functions.

## Known Issues

No known issues at this time. To report a problem, please open an issue on the GitHub repository. 

## Release Notes

### [1.2.0] - 2026-12-30

Added support for Python and other languages without curly braces, and fixed false
warnings for classes, structs, and braces in strings or comments. Also added warnings 
as you type, limits for individual languages, and options for which lines count. See the 
[change log](CHANGELOG.md) for details.

### [1.1.1] - 2025-01-13

Updated documentation for clarity.

### [1.1.0] - 2024-07-29

#### Added
- New command `under30.setFunctionLengthLimit` to allow users to dynamically change the function length limit.
- Updated extension to check function lengths based on the user-defined limit.

### [1.0.3] - 2024-06-05

Updated documentation and corrections for under-30 VS Code Extension.

### [1.0.2] - 2024-06-06

Updated documentation and corrections for under-30 VS Code Extension.

### [1.0.0] - 2024-06-05

Initial release of under-30 VS Code Extension.
