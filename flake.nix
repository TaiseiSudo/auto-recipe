{
  description = "auto-recipe の開発環境";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.11";

  outputs = { nixpkgs, ... }:
    let
      system = "x86_64-linux";
      pkgs = nixpkgs.legacyPackages.${system};

      # aws amplifygen3 には 2.43.0 以降が要るが、nixpkgs はまだ古いので、版だけを上げる。
      # AWS 公式の配布ファイルは、同梱の sqlite を Node.js にも読み込ませてしまい、local run が止まるので使わない
      python3 = pkgs.python3.override {
        packageOverrides = final: prev: {
          # AWS CLI 2.44.5 が求める版
          awscrt = prev.awscrt.overridePythonAttrs (old: rec {
            version = "0.38.1";
            src = pkgs.fetchPypi {
              inherit (old) pname;
              inherit version;
              hash = "sha256-Dc6/qnDPB5EzzSNSEZ49Bem4yh0WIXNs+1TAPz1f7w8=";
            };
          });
        };
      };
      awscli = (pkgs.awscli2.override { inherit python3; }).overridePythonAttrs (old: rec {
        version = "2.44.5";
        src = pkgs.fetchFromGitHub {
          owner = "aws";
          repo = "aws-cli";
          tag = version;
          hash = "sha256-XYDZN1/WvWdbJzcIMR+z7gkXNIy8ziszWyFK8zZ+gik=";
        };
        doCheck = false; # aws-cli 自身の単体テストは時間がかかるので省く(版の確認は動く)
      });
    in
    {
      devShells.${system} = {
        default = pkgs.mkShellNoCC {
          packages = [
            pkgs.nodejs_24
            pkgs.pnpm
            awscli
          ];
        };
        # GitHub Actions 用。組み立てに時間がかかる AWS CLI を除く
        checks = pkgs.mkShellNoCC {
          packages = [
            pkgs.nodejs_24
            pkgs.pnpm
          ];
        };
      };
    };
}
