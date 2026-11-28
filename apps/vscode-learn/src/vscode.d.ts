// The subset of @types/vscode 1.85 this extension uses; the real module is supplied by the editor at runtime.
declare module "vscode" {
  export interface Disposable {
    dispose(): unknown;
  }

  export type Event<T> = (listener: (event: T) => unknown) => Disposable;

  export interface Thenable<T> extends PromiseLike<T> {}

  export class Uri {
    static parse(value: string, strict?: boolean): Uri;
    static file(path: string): Uri;
    readonly scheme: string;
    readonly fsPath: string;
    toString(skipEncoding?: boolean): string;
  }

  export class Position {
    constructor(line: number, character: number);
    readonly line: number;
    readonly character: number;
  }

  export class Range {
    constructor(start: Position, end: Position);
    readonly start: Position;
    readonly end: Position;
    readonly isEmpty: boolean;
  }

  export class Selection extends Range {}

  export enum ViewColumn {
    Active = -1,
    Beside = -2,
    One = 1,
  }

  export enum DiagnosticSeverity {
    Error = 0,
    Warning = 1,
    Information = 2,
    Hint = 3,
  }

  export interface Diagnostic {
    readonly range: Range;
    readonly message: string;
    readonly severity: DiagnosticSeverity;
    readonly source?: string;
    readonly code?: string | number | { value: string | number; target: Uri };
  }

  export interface DiagnosticChangeEvent {
    readonly uris: ReadonlyArray<Uri>;
  }

  export interface TextDocument {
    readonly uri: Uri;
    readonly isDirty: boolean;
    getText(range?: Range): string;
    positionAt(offset: number): Position;
    save(): Thenable<boolean>;
  }

  export interface TextEditor {
    readonly document: TextDocument;
    readonly selection: Selection;
  }

  export interface TextEditorSelectionChangeEvent {
    readonly textEditor: TextEditor;
  }

  export interface TextDocumentShowOptions {
    viewColumn?: ViewColumn;
    preserveFocus?: boolean;
    preview?: boolean;
    selection?: Range;
  }

  export interface InputBoxOptions {
    title?: string;
    prompt?: string;
    placeHolder?: string;
    password?: boolean;
    ignoreFocusOut?: boolean;
  }

  export interface MessageOptions {
    modal?: boolean;
    detail?: string;
  }

  export interface Webview {
    options: { enableScripts?: boolean; localResourceRoots?: ReadonlyArray<Uri> };
    html: string;
    readonly onDidReceiveMessage: Event<unknown>;
    postMessage(message: unknown): Thenable<boolean>;
  }

  export interface WebviewView {
    readonly webview: Webview;
    readonly onDidDispose: Event<void>;
  }

  export interface WebviewViewProvider {
    resolveWebviewView(
      webviewView: WebviewView,
      context: unknown,
      token: unknown,
    ): void | Thenable<void>;
  }

  export interface SecretStorage {
    get(key: string): Thenable<string | undefined>;
    store(key: string, value: string): Thenable<void>;
    delete(key: string): Thenable<void>;
  }

  export interface ExtensionContext {
    readonly subscriptions: Array<Disposable>;
    readonly secrets: SecretStorage;
  }

  export interface WorkspaceFolder {
    readonly uri: Uri;
  }

  export interface WorkspaceConfiguration {
    get<T>(section: string, defaultValue: T): T;
  }

  export interface ConfigurationChangeEvent {
    affectsConfiguration(section: string): boolean;
  }

  export class WorkspaceEdit {
    replace(uri: Uri, range: Range, newText: string): void;
    insert(uri: Uri, position: Position, newText: string): void;
    createFile(uri: Uri, options?: { overwrite?: boolean; ignoreIfExists?: boolean }): void;
  }

  export namespace window {
    const activeTextEditor: TextEditor | undefined;
    const onDidChangeActiveTextEditor: Event<TextEditor | undefined>;
    const onDidChangeTextEditorSelection: Event<TextEditorSelectionChangeEvent>;
    function registerWebviewViewProvider(
      viewId: string,
      provider: WebviewViewProvider,
      options?: { readonly webviewOptions?: { readonly retainContextWhenHidden?: boolean } },
    ): Disposable;
    function showInputBox(options?: InputBoxOptions): Thenable<string | undefined>;
    function showInformationMessage<T extends string>(
      message: string,
      options: MessageOptions,
      ...items: T[]
    ): Thenable<T | undefined>;
    function showInformationMessage(message: string): Thenable<string | undefined>;
    function showWarningMessage(message: string): Thenable<string | undefined>;
    function showTextDocument(uri: Uri, options?: TextDocumentShowOptions): Thenable<TextEditor>;
  }

  export namespace workspace {
    const workspaceFolders: ReadonlyArray<WorkspaceFolder> | undefined;
    const onDidChangeConfiguration: Event<ConfigurationChangeEvent>;
    const onDidSaveTextDocument: Event<TextDocument>;
    function getConfiguration(section?: string): WorkspaceConfiguration;
    function openTextDocument(uri: Uri): Thenable<TextDocument>;
    function applyEdit(edit: WorkspaceEdit): Thenable<boolean>;
  }

  export namespace languages {
    const onDidChangeDiagnostics: Event<DiagnosticChangeEvent>;
    function getDiagnostics(): Array<[Uri, Array<Diagnostic>]>;
  }

  export namespace commands {
    function registerCommand(
      command: string,
      callback: (...args: unknown[]) => unknown,
    ): Disposable;
    function executeCommand<T = unknown>(command: string, ...rest: unknown[]): Thenable<T>;
  }

  export namespace env {
    function asExternalUri(target: Uri): Thenable<Uri>;
  }
}
