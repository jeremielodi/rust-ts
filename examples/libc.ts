// SAFETY: getpid has no preconditions and standard output is open on descriptor 1.
unsafe(() => {
  console.log(libc.getpid(), libc.isatty(1));
});
