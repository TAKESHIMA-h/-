import path from "node:path";
import type { NextConfig } from "next";

/**
 * 個人利用のローカルファーストアプリなので静的書き出し（output: "export"）にしている。
 * サーバーを持たず、データはブラウザの IndexedDB にだけ保存される。
 * Cache Components / Partial Prefetching は静的書き出しでは未対応のため無効。
 */
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  turbopack: {
    // リポジトリ直下に別プロジェクトの lockfile があるため、このフォルダをルートに固定する
    root: path.resolve(__dirname),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
