{
  violations = [
    { policy = "cargo-deny/unsound"; subject = "Cargo.toml"; digest = "6a8e8f9b199c135505119f38bc066457e58df1b11fd82d0433eb17702c4e8e40"; }
    { policy = "cargo-deny/vulnerability"; subject = "Cargo.toml"; digest = "c2e2766ff4cc97b858b10c65f099af0abf2348433f3725302c1b57d3ddd9fc23"; }
    { policy = "clippy/clippy::expect_used"; subject = "crates/slopkit-analytics/src/client.rs"; digest = "84088711101b303a4326767a523608b221a96b44c6adc54ed73b0460f7315e80"; }
    { policy = "gitlab-ci/no_heredocs"; subject = ".gitlab-ci.yml"; digest = "6b776391f0c6755fffb5d60bb09856544330b47b8bafb7be3715eb758016c8dd"; }
    { policy = "nixfmt/nixfmt"; subject = "deploy.nix"; digest = "6302983b7fd070329b4be8f6f638fda04dc13389a3a01b68b2a8d1c0184ab49f"; }
  ];
}
