{
  inputs.push.url = "git+https://gitlab.techtailors.net/slopkit/push?ref=main";
  inputs.nixpkgs.follows = "push/nixpkgs";
  outputs = { push, ... }: { lib.x86_64-linux = push.lib.x86_64-linux; };
}
