import type { Editor } from "@tiptap/core";
import { createRef, useState } from "react";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../test/render";

import { ComposerPromptEditorTiptap } from "./ComposerPromptEditorTiptap";

function Host({ value }: { readonly value: string }) {
  const [prompt, setPrompt] = useState({ value, cursor: value.length });
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setPrompt({ value, cursor: value.length });
  }
  return (
    <ComposerPromptEditorTiptap
      editorRef={createRef()}
      value={prompt.value}
      cursor={prompt.cursor}
      richTextEnabled
      contextRecords={new Map()}
      skills={[]}
      disabled={false}
      placeholder=""
      onChange={(next, cursor) => setPrompt({ value: next, cursor })}
      onPaste={() => {}}
      onCommandKeyDown={() => false}
    />
  );
}

function editorIn(container: HTMLElement) {
  const element = container.querySelector<HTMLElement & { editor: Editor }>(".tiptap");
  if (!element?.editor) throw new Error("Composer did not mount");
  return element.editor;
}

// Tiptap tears an editor down one tick after render unless its mount effect ran by then. A heavy
// mount can miss that window, and StrictMode's effect replay then sees the torn-down instance.
it("replaces an editor Tiptap tore down instead of writing to it", async () => {
  await using screen = await render(<Host value="hello" />);
  const torn = editorIn(screen.container);

  await act(() => torn.destroy());
  await screen.rerender(<Host value="hello there" />);

  const editor = editorIn(screen.container);
  expect(editor).not.toBe(torn);
  expect(editor.getText()).toBe("hello there");
  await act(() => editor.view.focus());
  await userEvent.keyboard("{End}!");
  expect(editorIn(screen.container).getText()).toBe("hello there!");
});
