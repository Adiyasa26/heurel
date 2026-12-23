(() => {
  const finish = () => {
    globalThis.__heurelPreviewComposition?.resolve();
    delete globalThis.__heurelPreviewComposition;
  };
  document.addEventListener(
    "compositionstart",
    () => {
      finish();
      globalThis.__heurelPreviewComposition = Promise.withResolvers();
    },
    true,
  );
  document.addEventListener("compositionend", finish, true);
  document.addEventListener("blur", finish, true);
})();
