# Evidence

All transactions are on **Stellar testnet**, signed by the admin/relayer identity
`GA7M3SIAT46XHBWAQSA24OUHG57XCZVAEVPPZ3DBCBXMQ2XHX3NFQLHH` (`alice` in the Stellar CLI keystore).
Explorer: `https://stellar.expert/explorer/testnet/tx/<hash>`.

## Main deployment: `CC4XNCSBJEGE7J5SQMUXXY2XBRUQZ53PI3SDSUQDPEIS4ZXYLONJWAIZ`

### v1 (first circuit, `MeiaEntrada` template name)

| Step | Tool | Tx |
| --- | --- | --- |
| Upload WASM | `ctg deploy verifier` | `5fef7ca7808f51dfbc5fd34c2301c9715228040b6b42fe64bae6d88a4bcf7e8d` |
| Create contract | `ctg deploy verifier` | `ee7857a6b8c63cb3fc81dd1370e644d442668f9b3a1e64d4c9422d3a97a2ff40` |
| `set_root` | `ctg invoke` | `255ce6b4386dab71d5a153fbc7fb669a9d328626de900d909a68c712e36cb935` |
| `create_event(1)` | `ctg invoke` | `2f963cfcb1d79ed8daebe73d754d694213289b514633dc433b9a3d8e5ade9934` |
| `claim`: ana (student) ✔ | `scripts/halfpass` | `04d5c2eca89e0d6504480b2055d0951f77670acf77355b73039a423ccb16b9bc` |

Logs: [`v1/testnet-run-1.txt`](v1/testnet-run-1.txt), [`v1/testnet-rejections.txt`](v1/testnet-rejections.txt).

### Upgrade v1 → v2 with `ctg upgrade` (same contract ID, state preserved)

New circuit (renamed template, which means a new ceremony and a new embedded VK) plus a new contract
(claim counter, `root` in the `Claimed` event, `version()`).

| Step | Tx |
| --- | --- |
| Upload v2 WASM | `8b270ff9150861fe7bf2cd0a540ff161820b359412717eff56bddefe34741996` |
| `upgrade` (admin-only) | `d39b9432610ca7abb0402baaeda7592887d8845857439b96685b64c71dfa3177` |

Before/after (`version()` absent then `2`, WASM hash `c8cea734 → 92f0a419`, v1 nullifier
still spent): [`upgrade-v1-to-v2.txt`](upgrade-v1-to-v2.txt).

### v2 claims

| What | Path | Tx |
| --- | --- | --- |
| `set_root` (re-issued credentials) | `ctg invoke` | `2c4b8a75d976fb15383144ace62c7d964ffc4b2f857deb67b535ed0d2f217f90` |
| ana, event 1 ✔ | CLI | `48b8a36ecef22a36be148ae02517daa3d3e7075154c9bf262bfa15e4a33fd5f1` |
| joao, event 1 ✔ | CLI | `948e0d6c8c13be5386dc083f05dd8642a98f46ad3647758bf3fc734049463b1a` |
| lucia (exactly 60), event 1 ✔ | CLI | `9e681cc5322c8c533fa7c509bf2e80c87af0d99ded03cfc6183d5d78c1d89bc0` |
| `create_event(2)` | `ctg invoke` | `abe4c07bd4607136942c98932204005f0a1bc5aaf761ff4f204b624fb48ecf5e` |
| ana, event 2 ✔ | relayer API (`curl`) | `8ae15f137a1df09fc805ab476262bfdee9ace6588616cbf59104f4ad8b8777ab` |
| joao, event 2 ✔ | **web app, proof generated in the browser** | `2ae299c74ea40871867ae7df99f605cd2cab81f566847a6dce910f3060d092ac` |
| lucia, event 2 ✔ | **web app, proof generated in the browser** | `78c1c9b2994c18776092bb97801b719610a2b0454d991d5143e2dd5b97fe09e5` |
| ana, event 4 ✔ (README screenshot) | **web app, proof generated in the browser** | `fd0555325694a4fb856f664088729657c62720cd053759ce268056b4225d2583` |
| lucia, event 4 ✔ (after a forged attempt rejected with `#7`, redesigned UI) | **web app, proof generated in the browser** | `473d4392978d9106a456ceccd338e8ccca4cd2a40d4b58b8a4db590f3fe4f2d3` |
| pedro, event 2 ✔ (after a forged attempt rejected with `#7`; replay then rejected with `#6`) | **web app, redesigned UI** | `500c57e2b0b2c320f35c2e2691c20f7bb881ef054b66b7be9ed582517ac53c23` |
| joao, event 4 ✔ | **web app, redesigned UI** | `0dfb8a7c821c61ab1bbd8ed59bc895e5d4086159b0715dac1e11b9132a98f01c` |
| pedro, event 4 ✔ (README screenshot run) | **web app, redesigned UI** | `efc1bc1eae19c11065cf0cfee91b26182cc4ba52415389ef0ef5fee0ab4ca9f2` |
| ana, event 3 ✔ | **web app, redesigned UI** | `ebfe0e73949913f13a5e362f6899be704459577853ae433ebd39946705ebe0bc` |
| lucia, event 3 ✔ (README screenshot) | **web app, redesigned UI** | `6268ed8e9c5ed34e9268581a4a3d1241c1d1a1a8bc54a3b6764e93e5f97384cd` |
| ana, event 5 ✔ (README screenshot, redesigned UI) | **web app, redesigned UI** | `087ea0000100e8d1e1fa5129230f6852e3126f38adb2421c238e051e60b2ca4c` |
| joao, event 3 ✔ (first take of the demo video) | **web app, recorded in headed Chrome** | `5efd9a4ab6737ac9984d18d9127bc111f841d8ebea7db8bb5fe58bf1647c1c31` |
| joao, event 5 ✔ (demo video: forged `#7` → accepted → replay `#6`) | **web app, recorded in headed Chrome** | `9da6a88869b5a2b34e43df250170af81c842c4c45f13b9492b512960de320c3f` |

Events 3, 4 and 5 were registered with `ctg invoke verifier.create_event` for the demo video and screenshots.
Relayer log (JSON lines, public data only): [`relayer.log`](relayer.log).

### Upgrade v2 → v3 with `ctg upgrade`: key from the Stellar-beacon ceremony

`ctg zk import-ceremony` + `verify-ceremony` ([`docs/CEREMONY.md`](../docs/CEREMONY.md)), then `ctg zk build --embed-vk`, `ctg build`, `ctg upgrade`. Same contract ID; WASM `92f0a419 → dd64a1c2`, `version()` `2 → 3`, `claims(5)` still `2` ([`upgrade-v2-to-v3.txt`](upgrade-v2-to-v3.txt)).

| What | Tx |
| --- | --- |
| Upload v3 WASM | `837bd8b7dce8ab1b9ff31cbf791ccf57be083198fece4e523db518a0c083a264` |
| `upgrade` (admin-only) | `9b6710696c42e85a72f7c2b8b55515bb345927c5ca0b0b06ff99c321de6dda53` |
| `create_event(6)`, Bumba Meu Boi, São Luís | `cbc44559711111b1fa7ae58929d0a6a8a89fb58c58dcbbcdddad10b5651903bd` |
| ana, event 6 ✔ (proof made with the ceremony key, after a forged attempt rejected with `#7`; the replay was then rejected with `#6`) | `51f8aef1f69eb2d9f656ed434e336bcf472081063a6662648a6e19fb282c0d53` |

Log: [`testnet-v3-claims.txt`](testnet-v3-claims.txt).

Rejections, all returned by the deployed contract:

- CLI: replay → `#6 AlreadyClaimed`, forged nullifier → `#7 InvalidProof` ([`testnet-v2-claims.txt`](testnet-v2-claims.txt)).
- Relayer: replay `#6`, forged `#7`, foreign cutoff `#5 WrongCutoff`, malformed body → HTTP 400.
- Web app: "Attack demo: forge the nullifier" → `#7 InvalidProof`. Ineligible holder (maria) → the
  circuit refuses to build a witness in the browser.

The contract only rejects these in simulation, so they never reach the ledger: the Stellar CLI
and the relayer both refuse to submit a transaction that the contract rejects (no fee is
spent). Every CLI attempt, accepted or rejected, is saved with its proof and public signals in
[`claims/`](claims/).

### Incident found by the reproducibility test (kept for transparency)

The first clean-clone run of `scripts/demo.sh` called `ctg deploy verifier` while the cloned
`caatinga.artifacts.json` already held the main contract. Caatinga printed "✔ Deploy complete"
but **skipped** the deploy, so the script's `set_root` hit the main contract
(`a242639c…`, `6b4668bd…`, `38abd8d2…`). Its `ctg zk invoke` then failed (the new proof did not
match the embedded VK), which revealed the problem. The root was restored at `804b84e3…`.
Nullifiers and claims were not affected. `demo.sh` now deploys with `--force`. See friction
log #13.

## Clean-clone deployment (2026-12-08, ceremony key): `CBKUWUOUD56ILTPJEOWV5O6G47X7YUJ6OAR573MJJ64ARVDCTCE47LHV`

`git clone https://github.com/ftzparadevs/zk-halfpass` into an empty folder → `npm ci` → `SOURCE=alice bash scripts/demo.sh` (exit 0). `ctg zk build` reused the imported ceremony ("skipping dev trusted setup"), so this fresh contract embeds the same key as v3. Full log: [`clean-clone-demo.log`](clean-clone-demo.log).

| Step | Tx |
| --- | --- |
| Create contract (the v3 WASM was already uploaded) | `70611dbe43d502cd7ba060b68a723abc3e32fb67ecbf3ebbb015b706ee77f23c` |
| `set_root` | `8a77a19ba1f7eef969ee34383b38c23601e770ae8981be424dad478e5a69af5d` |
| `create_event(1..6)` | `b71bd024…`, `b2bd1e50…`, `76921603…`, `2ba29368…`, `2edb2374…`, `6e46aecd…` |
| ana ✔ (then replay `#6` and forged `#7`, both rejected) / joao ✔ / lucia ✔ | `d38aeed96f997a18eb523efe0869221f26dfa908f9c9fa7a9fbb472dadbd2a65`, `3a1b33c68ad07c5132d06f03d1bcba1bc6c12cd76b2c7528e9377f07169dcad7`, `96588bda04af3825359aca613ffaebfd8aef61eb228c0a22f2596d91fefb5ead` |

## Earlier clean-clone deployment (2026-12-07, dev key): `CA5B2NQBOMGLMPXETVCOT7BAHE7N6LW4UE5ZETTSLYQUJW5COZLFJU2X`

`git clone` → `npm ci` → `npm test` (64 passing at the time) → `SOURCE=alice bash scripts/demo.sh` (exit 0).

| Step | Tx |
| --- | --- |
| Upload WASM | `a162a93537c632033ffec84cd26dc390a3e0e95bc7db733784acd68118b83eb0` |
| Create contract | `c8b8377dca7bf90cd7a8becc2bc4aa948d17b57c64fc2f48e72c382a9f73f20b` |
| `set_root` | `32e436c85dc6da53f3c22a6fcb890489acfd1e6249f759385dfc62f202fd4b91` |
| `create_event(1)`, `create_event(2)` | `5c9a1733e3227ac2c7936b090c03e8c5ecd4520ec81f809b8c8fb2e3036fd97e`, `4683174ec50b70fbbe3ed6bde5fa5baf0a985ccbacafbdbeba4b75efe0cb2c09` |
| ana ✔ / joao ✔ / lucia ✔ | `3213c729e25f5292512d46d2625f70f23e39b0514f3a857397bb8f11d512c60e`, `864c962ba529e09549d9cbedb40031d7154832de6e50ea2db2bb499786f57452`, `98a35c93dcc5024edae7fa41070d05c28b02e7ab41d5a0b5f2c68794b8a8f884` |
