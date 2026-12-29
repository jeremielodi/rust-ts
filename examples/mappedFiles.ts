// Native only. Run from the repository root while the sample header is unchanged.
function inspectHeader(): void {
  using file = openReadOnly("examples/cInterop.h");
  console.log(file.descriptor(), file.size());
  // SAFETY: The sample header stays unchanged until the view is released here.
  unsafe(() => {
    using view = file.mapReadOnly();
    console.log(view.byteLength(), view.byteAt(0));
  });
}

inspectHeader();
