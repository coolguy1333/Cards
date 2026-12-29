# Changelog

## [3.3.1](https://github.com/coolguy1333/Cards/compare/v3.3.0...v3.3.1) (2026-12-29)


### Bug Fixes

* update semver to a patched version ([dcbcee4](https://github.com/coolguy1333/Cards/commit/dcbcee455e79324cde67ec87bc92b63a8eea59e6))
* update semver to a patched version (npm audit fix) ([8c8483d](https://github.com/coolguy1333/Cards/commit/8c8483d0d623dccd3822fe0a876860905ea3e034))

## [3.3.0](https://github.com/coolguy1333/Cards/compare/v3.2.0...v3.3.0) (2026-12-20)


### Features

* add subject filter chips (AP, Core, Math, Science...) to the class home page ([863355f](https://github.com/coolguy1333/Cards/commit/863355f4930e3869dac5579ea2ab8901be74a55b))
* add subject filter chips on the class home page ([79d27e9](https://github.com/coolguy1333/Cards/commit/79d27e97b953bf163d0dd4a6bd0d0f35ad1d2076))


### Bug Fixes

* put the newer classes under their subject filters ([7bcf31a](https://github.com/coolguy1333/Cards/commit/7bcf31a3bec709721f7a90fefd6afdcde582d4f0))
* put the newer classes under their subjects ([73d10e3](https://github.com/coolguy1333/Cards/commit/73d10e39eb62cd0b4b804b5f4cfd6a677b05d734))

## [3.2.0](https://github.com/coolguy1333/Cards/compare/v3.1.0...v3.2.0) (2026-12-20)


### Features

* show full class names under abbreviated tiles and make them searchable ([da7bd1c](https://github.com/coolguy1333/Cards/commit/da7bd1c0f6eefdac3205d027d80509cbb038069e))
* show the full class name under abbreviated class tiles and search it ([aedd07d](https://github.com/coolguy1333/Cards/commit/aedd07d2d244905bac46aa43e87ec1a070b0a80c))

## [3.1.0](https://github.com/coolguy1333/Cards/compare/v3.0.1...v3.1.0) (2026-12-20)


### Features

* add a class search box on the home page ([cac4348](https://github.com/coolguy1333/Cards/commit/cac4348450ae74424329ca8523f2383a1727127b))
* add a search box for classes on the home page ([e3fdfe3](https://github.com/coolguy1333/Cards/commit/e3fdfe36b566da257eb0e8575148484d42133df2))
* add an update_class connector tool ([6bba696](https://github.com/coolguy1333/Cards/commit/6bba696085294e1d3729915621fec0345c8c76f9))
* add an update_class connector tool to rename or recolor a class ([5d3353a](https://github.com/coolguy1333/Cards/commit/5d3353aa0457072ba23925624338bc8ef8476c5d))

## [3.0.1](https://github.com/coolguy1333/Cards/compare/v3.0.0...v3.0.1) (2026-12-20)


### Bug Fixes

* keep the colored Cards logo part with no space after the class name ([d522c09](https://github.com/coolguy1333/Cards/commit/d522c096b79e177f2b7ea7ea890c06515552ec5d))
* keep the colored Cards part of the logo, no space after the class name ([f4bcdac](https://github.com/coolguy1333/Cards/commit/f4bcdac2cdfaf1f0c7374d8234794be6587a3900))

## [3.0.0](https://github.com/coolguy1333/Cards/compare/v2.2.3...v3.0.0) (2026-12-20)


### ⚠ BREAKING CHANGES

* remove sign-in, add MCP connector for reading and adding cards

### Features

* add a homepage that lists the classes ([958492a](https://github.com/coolguy1333/Cards/commit/958492ad15b44a7c7a9b621e2c03e6332c4ff368))
* add a homepage that lists the classes ([8aaf9cb](https://github.com/coolguy1333/Cards/commit/8aaf9cbfb388ad634fe274f600991f70a479ee86))
* remove sign-in, add MCP connector for reading and adding cards ([055ec5b](https://github.com/coolguy1333/Cards/commit/055ec5bdadd75ac28d80baac50d7955c4aa2fc16))
* show class name in header, drop class nav bar and Home link ([2e0ae4c](https://github.com/coolguy1333/Cards/commit/2e0ae4c512a9297be2530d94e0a51a242f006a5b))
* show the class name in the header and drop the nav bar in class view ([579250e](https://github.com/coolguy1333/Cards/commit/579250e02ed041f4a6791a58fed3b8407addf2a9))

## [2.2.3](https://github.com/coolguy1333/Cards/compare/v2.2.2...v2.2.3) (2026-12-15)


### Bug Fixes

* remove owner-specific setup details ([107a9c6](https://github.com/coolguy1333/Cards/commit/107a9c6d0b7a416b280467a1b075a4e92135960e))
* remove owner-specific setup details ([a23f375](https://github.com/coolguy1333/Cards/commit/a23f375c31af465b10b613d6ee8ce0ffa0fc2042))

## [2.2.2](https://github.com/coolguy1333/Cards/compare/v2.2.1...v2.2.2) (2026-12-14)


### Bug Fixes

* replace personal email with routing address ([437d335](https://github.com/coolguy1333/Cards/commit/437d335e6ae52b98cfb247d7582186af2233dc8d))
* replace personal email with routing address ([3558500](https://github.com/coolguy1333/Cards/commit/3558500fbcc832c95f64480db77d3ca259ce0124))

## [2.2.1](https://github.com/coolguy1333/Cards/compare/v2.2.0...v2.2.1) (2026-12-05)


### Bug Fixes

* Docker defaults, production SESSION_SECRET and configurable trust proxy ([a1d81a8](https://github.com/coolguy1333/Cards/commit/a1d81a8971130bf16f8c95286df5e3070f640dda))
* make the documented docker run keep data on port 8080 ([cd2d6a6](https://github.com/coolguy1333/Cards/commit/cd2d6a631d1dff4016d2724c9fe5b38bf43970b6))
* require SESSION_SECRET in production and make trust proxy configurable ([2fca259](https://github.com/coolguy1333/Cards/commit/2fca25904976d00acb20699ad42699f408f1abd3))
* treat TRUST_PROXY=true as the safe private-proxy default ([2594289](https://github.com/coolguy1333/Cards/commit/2594289985f64db558dca6459804fb1a6a496e25))
* treat TRUST_PROXY=true as the safe private-proxy default ([502275d](https://github.com/coolguy1333/Cards/commit/502275d8b7801da35561920c716328df45711da5))

## [2.2.0](https://github.com/coolguy1333/Cards/compare/v2.1.1...v2.2.0) (2026-12-05)


### Features

* add APUSH Period 5 cards (1844–1877) ([18da059](https://github.com/coolguy1333/Cards/commit/18da0598a21a0757da337fd6627e36c663f0c458))


### Bug Fixes

* tighten Period 5 card wording to match existing cards ([ae321d3](https://github.com/coolguy1333/Cards/commit/ae321d387b6501e1e6fcb07364723d9368443bdc))

## [2.1.1](https://github.com/coolguy1333/Cards/compare/v2.1.0...v2.1.1) (2026-11-30)


### Bug Fixes

* **deps:** upgrade google-auth-library to clear uuid advisory ([f8231c3](https://github.com/coolguy1333/Cards/commit/f8231c3c2e45598fe8c4790baebdc18f9defa86d))
* **deps:** upgrade google-auth-library to clear uuid advisory ([d023d5f](https://github.com/coolguy1333/Cards/commit/d023d5f47b5721e308bcd3c12d8806c3a39d0958))

## [2.1.0](https://github.com/coolguy1333/Cards/compare/v2.0.0...v2.1.0) (2026-11-30)


### Features

* storage cap, paged cards, streamed export, write rate limit and ALLOWED_DOMAINS ([dc2bf0d](https://github.com/coolguy1333/Cards/commit/dc2bf0d9032f6fc8511f50dd133ed68bc54fc2e6))
* storage cap, paging, streamed export, rate limits, safer sessions and sign-in ([ada1cbe](https://github.com/coolguy1333/Cards/commit/ada1cbe1026a4e699130bc384e58d5fd4eec92b6))


### Bug Fixes

* add PKCE (S256) and a nonce to Google sign-in ([dc2bf0d](https://github.com/coolguy1333/Cards/commit/dc2bf0d9032f6fc8511f50dd133ed68bc54fc2e6))
* **deps:** update body-parser and qs (npm audit fix) ([dc2bf0d](https://github.com/coolguy1333/Cards/commit/dc2bf0d9032f6fc8511f50dd133ed68bc54fc2e6))
* find the built-in APUSH class by a fixed slug instead of its name ([dc2bf0d](https://github.com/coolguy1333/Cards/commit/dc2bf0d9032f6fc8511f50dd133ed68bc54fc2e6))
* move https sessions to a __Host- cookie and end all sessions on sign-out ([dc2bf0d](https://github.com/coolguy1333/Cards/commit/dc2bf0d9032f6fc8511f50dd133ed68bc54fc2e6))
