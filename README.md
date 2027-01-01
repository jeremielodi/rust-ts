# rust-ts

Langage à syntaxe **TypeScript** qui compile vers du **Rust idiomatique**, compilé ensuite par `rustc` en binaire natif.

- **Principe** : un fichier rust-ts est du TypeScript valide. L'éditeur (VS Code) ne signale aucune erreur, et on évite la syntaxe complexe de Rust (`&`, lifetimes, `trait`/`impl`). Le compilateur gère emprunts et clones tout seul.
- **Cible** : backend web (Axum/Actix) avec les performances de Rust. Le frontend/WASM viendra plus tard.
- **Compilateur** : écrit en TypeScript, avec [Oxc](https://oxc.rs/docs/guide/usage/parser) pour l’analyse syntaxique et `rustc` pour la compilation native.

## Démarrage

Installe Node.js **20.19 ou ultérieur dans la branche 20**, ou **22.12 et versions ultérieures**. Conserve les dépendances facultatives de npm pour installer la liaison native d’Oxc adaptée à ta plateforme. Les commandes `build` et `run` ont aussi besoin de `rustc` et de l’éditeur de liens de ta plateforme.

```sh
npm install
npm run dev -- examples/add.ts     # génère examples/add.rs
npm run build                      # compile le compilateur dans dist/
node dist/index.js run examples/hello.ts
npm test                           # tests vitest (compile et exécute le Rust généré)
```

## Installer et tester `rust-ts` avec PowerShell

Après `npm install`, ouvre PowerShell à la racine du projet et exécute ces commandes.

```powershell
npm run build
npm link
rust-ts --help
```

`npm link` rend la commande `rust-ts` accessible depuis n’importe quel dossier si le répertoire global de npm figure dans ton `PATH`. Pour tester les exemples avec leurs chemins relatifs, reste à la racine du projet.

```powershell
rust-ts run examples/hello.ts
```

Le terminal affiche le message défini dans [hello.ts](examples/hello.ts). Tu peux ensuite tester les autres fonctionnalités.

```powershell
rust-ts examples/add.ts                 # Génère examples/add.rs
rust-ts build examples/add.ts           # Crée examples/add.exe sous Windows
rust-ts run examples/contracts.ts       # Teste les contrats
rust-ts run examples/traits.ts          # Teste le polymorphisme
rust-ts run examples/loops.ts           # Affiche 16 4
rust-ts run examples/arrays.ts          # Teste filter, map, includes et join
rust-ts run examples/iterators.ts       # Teste les closures, le tri et la recherche
rust-ts run examples/defaults.ts        # Teste les paramètres facultatifs et le ternaire
rust-ts run examples/generics.ts        # Teste les fonctions et classes génériques
rust-ts run examples/standard.ts        # Trie des produits et recherche une clé équivalente
rust-ts run examples/conversions.ts     # Teste les conversions et les chaînes Unicode
rust-ts verify examples/conversions.ts  # Vérifie le contrat de nextByte
rust-ts run examples/modules/main.ts    # Compile et exécute trois fichiers ensemble
rust-ts run examples/objects.ts         # Crée des objets imbriqués
rust-ts run examples/templates.ts       # Affiche un inventaire sur plusieurs lignes
rust-ts run examples/arithmetic.ts      # Affiche 200 170 370
rust-ts build examples/add.ts --native  # Optimise pour le processeur local
```

Après une modification du compilateur, relance simplement `npm run build`. Le lien créé par `npm link` reste valable tant que le projet reste au même emplacement.

## Commandes

Sans `npm link`, tu peux utiliser `node dist/index.js` à la place de `rust-ts` depuis le dépôt. Pour essayer le paquet dans un autre projet, lance `npm pack` ici, puis `npm install /chemin/vers/rust-ts-0.0.1.tgz` dans ce projet. La commande `npx rust-ts` utilise alors le paquet installé.

```sh
rust-ts app.ts                     # écrit app.rs
rust-ts app.ts -o autre.rs         # choisit le fichier Rust
rust-ts app.ts --ast               # affiche l'arbre syntaxique en JSON
rust-ts app.ts --typed-ast         # affiche aussi les appels résolus et les emprunts
rust-ts build app.ts               # écrit app.rs et app (app.exe sous Windows)
rust-ts build app.ts --native -o demo
rust-ts run app.ts                 # compile puis exécute
rust-ts run app.ts --dev           # active les vérifications de développement
rust-ts build app.ts --dev -o demo
rust-ts verify app.ts              # prouve les contrats avec le solveur Z3
rust-ts test                       # cherche les tests dans le dossier courant
rust-ts test examples/modules      # limite la recherche à un dossier
rust-ts test examples/modules/checks.ts -- addition
rust-ts node-app/ -o rust-app/      # un dossier Node.js → un dossier Rust
rust-ts build node-app/ -o rust-app/
```

`build` et `run` écrivent le Rust à côté du fichier source. L’option `-o` choisit alors le chemin de l’exécutable. Un fichier déjà généré est remplacé. En revanche, si `app.rs` existe et n’a pas été écrit par rust-ts, la commande s’arrête sans rien modifier : renomme-le ou déplace-le. `--native` optimise pour le processeur local et peut limiter la portabilité. `run` transmet les arguments placés après `--`, les flux standard et le code de sortie du programme. Les erreurs de `rustc` renvoient au fichier `.rs` généré.

### Un dossier Node.js, un dossier Rust

Pour une application en plusieurs fichiers, donne le dossier Node.js entier : le Rust est écrit dans un autre dossier, avec la même arborescence.

```sh
rust-ts build examples/layout/node-app -o examples/layout/rust-app
```

```text
examples/layout/node-app/        examples/layout/rust-app/
  server.ts                        server.rs        server.exe
  routes/products.ts               routes/products.rs
  models/products.ts               models/products.rs
  scripts/report.ts                scripts/report.rs  scripts/report.exe
                                   rust_ts/express.rs
```

- Les programmes du dossier sont les fichiers qu'aucun autre fichier n'importe et qui exécutent quelque chose : du code au premier niveau ou une fonction `main`. Ici, `server.ts` et `scripts/report.ts`. Les fichiers de déclarations, de tests, `node_modules` et le dossier Rust lui-même sont ignorés.
- Chaque module importé a son propre fichier, à la place de sa source, déclaré par le programme avec `#[path = "models/products.rs"] mod products;`. Un module venant d'un paquet va dans `packages/`.
- Deux programmes partagent les fichiers de leurs modules communs. Si le serveur envoie `Product` en JSON, le script reçoit le même `#[derive(serde::Serialize)]`. Un module qui se compilerait autrement pour chacun est refusé : compile alors ces programmes un par un.
- Sans `-o`, le dossier Rust est `<dossier>-rust`, à côté du dossier Node.js. `build` écrit les exécutables à côté des programmes, et `run` exécute le programme du dossier s'il n'y en a qu'un.
- Un fichier seul (`rust-ts build server.ts`) se compile comme avant, avec ses modules dans un seul fichier `.rs`.

### Code de support : le dossier `rust_ts/`

Le fichier généré ne contient que la traduction de ton programme. Le code de support dont il a besoin est écrit à côté, un fichier par fonctionnalité, dans un dossier `rust_ts/` :

| Fichier | Écrit quand le programme utilise |
| --- | --- |
| `rust_ts/collections.rs` | un `Map` ou un `Set` parcouru (ordre d'insertion de JavaScript) |
| `rust_ts/fetch.rs` | `fetch` |
| `rust_ts/express.rs` | Express et ses middleware : `express.json()`, `cors`, `morgan`, `helmet`, `express-rate-limit`, `multer`... |
| `rust_ts/postgres.rs` | `pg` |
| `rust_ts/auth.rs` | `jsonwebtoken` ou `bcrypt` |
| `rust_ts/template.rs` | `handlebars` |
| `rust_ts/csv.rs` | `papaparse` |
| `rust_ts/excel.rs` | `exceljs` |
| `rust_ts/browser.rs` | `puppeteer` |
| `rust_ts/word.rs` | `docx` |
| `rust_ts/ws.rs` | `ws` (`WebSocketServer` attaché au serveur Express) |

Le programme déclare seulement les modules qu'il utilise, puis importe les noms dont il a besoin :

```rust
mod rust_ts {
    pub mod express;
}
use rust_ts::express::{ExpressResponse, express_listen, express_not_found, express_route};
```

Il n'y a pas de `mod.rs`. Plusieurs programmes d'un même dossier (`server.rs` et `users.rs`, par exemple) partagent donc `rust_ts/`, même s'ils n'utilisent pas les mêmes modules. Ces fichiers sont régénérés à chaque compilation : ne les modifie pas. Dans un projet Cargo, ils sont dans `src/rust_ts/`. Comme `src/main.rs`, ils portent une empreinte, et le générateur refuse de remplacer un fichier modifié à la main.

### Générer un projet Cargo

```sh
rust-ts cargo examples/packages/main.ts
cargo run --offline --manifest-path examples/packages/main-cargo/Cargo.toml
```

Le programme affiche `Cart ready` puis `Total 29`. La commande génère un projet autonome dans `<nom>-cargo` à côté du fichier TypeScript. Pour choisir le dossier, utilise `rust-ts cargo app.ts -o mon-projet`. Le projet contient un manifeste `Cargo.toml` et un fichier `src/main.rs` qui regroupe les modules. Les dépendances Tokio, Serde ou regex sont ajoutées selon les opérations utilisées.

Après avoir modifié le TypeScript, relance la même commande. Garde la première ligne du manifeste pour que le générateur reconnaisse le projet. Il conserve les personnalisations de `Cargo.toml`, le fichier `Cargo.lock` et le dossier `target`. Il refuse de remplacer un fichier `src/main.rs` modifié manuellement ou de reprendre un dossier non vide qu’il ne reconnaît pas.

Pour exécuter les tests intégrés avec Cargo, génère le projet depuis le fichier de tests.

```sh
rust-ts cargo examples/modules/checks.ts
cargo test --offline --manifest-path examples/modules/checks-cargo/Cargo.toml
```

### Fonctions asynchrones et Tokio

```sh
rust-ts run examples/async/main.ts --dev
rust-ts cargo examples/async/main.ts
cargo run --manifest-path examples/async/main-cargo/Cargo.toml
```

Les deux exécutions affichent `share: 4`, puis `error: division by zero`. Le [service](examples/async/service.ts) renvoie un `Promise<Result<int, string>>`. Le [programme principal](examples/async/main.ts) attend la réponse et traite les deux cas avec `match`.

```ts
async function double(n: int): Promise<int> {
  return n * 2;
}

async function main(): Promise<void> {
  console.log(await double(21));
}
```

Déclare explicitement `Promise<T>` et utilise `await` directement sur chaque appel asynchrone. Le compilateur produit des fonctions Rust `async fn` et des appels `.await`. Un `main` asynchrone lance un runtime Tokio sur un seul thread. Avec `Promise<int>`, la valeur retournée devient le code de sortie.

Cette version prend en charge les fonctions nommées et les imports entre modules. Elle exclut les promesses stockées dans des variables, les callbacks asynchrones (sauf dans `Promise.all`, ci-dessous) et `await` au niveau du fichier. Les méthodes asynchrones sont décrites ci-dessous. Utilise `Result` pour les erreurs récupérables. La commande `verify` reste réservée aux fonctions synchrones.

Avec un `main` asynchrone, `run` et `build` utilisent un projet Cargo temporaire sans le cache des exécutables synchrones. Cargo peut télécharger Tokio lors du premier lancement. Pour conserver les artefacts de compilation, utilise `rust-ts cargo` et relance Cargo dans le dossier généré. Si tu as personnalisé ton manifeste, ajoute `tokio = { version = "1", features = ["rt"] }` sous `[dependencies]`.

#### Méthodes asynchrones

```ts
class Catalog {
  private books: Book[] = [];
  private lookups = 0;

  async byAuthor(author: string): Promise<Book[]> {
    await query();
    this.lookups += 1;
    return this.books.filter(b => b.author === author);
  }

  // Une méthode async attend les autres à travers `this`.
  async summary(author: string): Promise<string> {
    const total = await this.count();
    const found = await this.byAuthor(author);
    return `${found.length} of ${total} books by ${author}, ${this.lookups} lookups`;
  }

  static async seeded(): Promise<Catalog> {
    let catalog = new Catalog();
    await catalog.add("Dune", "Frank Herbert", 1965);
    return catalog;
  }
}
```

Rust généré (extrait) :

```rust
impl Catalog {
    async fn by_author(&mut self, author: &str) -> Vec<Book> {
        query().await;
        self.lookups += 1;
        self.books.iter().filter(|&b| b.author == author).cloned().collect::<Vec<_>>()
    }

    // Une méthode async attend les autres à travers `this`.
    async fn summary(&mut self, author: &str) -> String {
        let total = self.count().await;
        let found = self.by_author(author).await;
        format!("{} of {total} books by {author}, {} lookups", found.len() as i32, self.lookups)
    }
    // ...
}
```

- Une méthode `async` d’une classe devient une `async fn` de son `impl`. Elle prend son objet comme les autres méthodes : `&self`, `&mut self` quand elle le modifie, rien pour une méthode `static`. Comme pour les fonctions, elle déclare `Promise<T>`, et chaque appel est attendu avec `await` : `await catalog.summary("...")` devient `catalog.summary("...").await`, `await Catalog.seeded()` devient `Catalog::seeded().await`.
- Ces méthodes s’appellent depuis les fonctions async, les autres méthodes async (`await this.count()`), `main` et les handlers des routes Express. Les classes génériques peuvent en avoir.
- Un appel non attendu, ou `await` devant une méthode qui n’est pas async, est une erreur de compilation.
- Ne sont pas encore pris en charge : une méthode async qui implémente une méthode d’interface (les traits Rust aux méthodes async ne s’utilisent pas en `dyn`), et les erreurs lancées par une méthode qui atteindraient un `try` de l’appelant (comme pour les méthodes synchrones). Un modèle partagé au niveau du module (`export default new BookModel()`, avec un pool déclaré à côté) viendra avec les constantes de module.

Voir [library.ts](examples/async/library.ts), comparé à Node.js par `tests/asyncMethods.test.ts`.

#### Promise.all et attentes

```ts
// Les deux appels s'exécutent ensemble : la page est prête avant le total.
const [total, page] = await Promise.all([countItems(), pageOfItems(2)]);

// Une promesse par élément ; les résultats gardent l'ordre des éléments.
const stocks = await Promise.all(items.map(async (item) => {
  const stock = await stockOf(item);
  return `${item.name}: ${stock} (${started})`;
}));

// Une pause avant de réessayer.
await new Promise(r => setTimeout(r, 10));
```

Rust généré :

```rust
// Les deux appels s'exécutent ensemble : la page est prête avant le total.
let (total, page) = crate::rust_ts_join2(count_items(), page_of_items(2)).await;

// Une promesse par élément ; les résultats gardent l'ordre des éléments.
let stocks = {
    let started = &started;
    crate::rust_ts_join_all(items.iter().map(|item| async move {
        let stock = stock_of(item).await;
        format!("{}: {stock} ({started})", item.name)
    }).collect::<Vec<_>>()).await
};

// Une pause avant de réessayer.
tokio::time::sleep(std::time::Duration::from_millis(10)).await;
```

- Les promesses de `Promise.all` s'exécutent ensemble sur la tâche courante, comme sur la boucle d'événements de Node.js : leurs attentes (une requête, un fetch, une minuterie) se chevauchent, sur un seul thread. Il n'y a donc ni copie des valeurs, ni contrainte `Send`.
- `Promise.all([f(), g()])` donne un tuple, qu'on déstructure avec `const [a, b] = ...`. `Promise.all(items.map(async (item) => ...))` donne un tableau dans l'ordre des éléments. Une fonction fléchée qui renvoie l'appel (`items.map(item => f(item))`) convient aussi. Les variables lues hors de la fonction fléchée sont prêtées à chaque future (`let started = &started;`).
- Les jonctions `rust_ts_join2`, ..., `rust_ts_join_all` sont écrites dans `rust_ts/promise.rs`, sans dépendance.
- `await new Promise(r => setTimeout(r, ms))` attend avec la minuterie de Tokio. Un délai négatif attend comme 0.
- Les erreurs des appels atteignent un `try` ou l'appelant : `try { const [a, b] = await Promise.all([f(), g()]); } catch (e) { ... }`. Le `catch` reçoit la première erreur survenue. Rust attend d'abord la fin des autres appels, alors que Node.js entre tout de suite dans le `catch` et laisse les autres finir derrière. Un argument qui lève une erreur (`f(check(n))`) est évalué avant le départ des appels. Voir [promiseErrors.ts](examples/async/promiseErrors.ts).
- La fonction fléchée peut ne rien renvoyer : `await Promise.all(items.map(async item => { await save(item); }))`.
- Ne sont pas encore pris en charge : une promesse rangée dans une variable, et `Promise.allSettled` / `race`.

#### new Promise

`new Promise((resolve, reject) => { ... })` attend une valeur qu'un callback ou une minuterie donne plus tard :

```ts
function read(id: int): Promise<string> {
  return new Promise((resolve, reject) => {
    if (id < 0) return reject(new Error("negative id"));
    load(id, resolve, reject);
  });
}
```

```rust
async fn read(id: i32) -> Result<String, crate::RustTsError> {
    let promise = crate::RustTsPromise::<String>::new();
    let resolve = promise.resolve();
    let reject = promise.reject();
    if id < 0 {
        reject.call(crate::RustTsError::new("Error", String::from("negative id")));
    } else {
        load(id, |value: &str| resolve.call(value.to_owned()), |error: &crate::RustTsError| reject.call(error.clone()));
    }
    Ok(promise.settled().await?)
}
```

- Une promesse s'attend ou se renvoie dans une instruction à elle : `const x = await new Promise<string>(...)`, `x = await new Promise<string>(...)`, `await new Promise<void>(...)` ou `return new Promise(...)`. Une fonction qui renvoie `new Promise` n'a pas besoin de `async`.
- Le type vient de `new Promise<string>`, du type de la variable ou du type de retour `Promise<string>`.
- `resolve` et `reject` s'appellent dans la fonction, dans une minuterie ou dans un callback, et se passent comme des fonctions : `bus.on(resolve)`. Seul le premier appel compte. `reject` prend une `Error`.
- Un `reject`, ou une erreur lancée par la fonction, atteint le `try` autour du `await`, ou l'appelant.
- Une promesse dont personne n'appelle `resolve` ni `reject` attend sans fin : le programme ne s'arrête pas, alors que Node.js se termine quand il n'a plus rien à faire.
- `return` est accepté dans les `if` de la fonction, pas encore dans ses boucles, ses `switch` et ses `try`.

Essaie `rust-ts run examples/async/newPromise.ts`.

#### setTimeout et setInterval

```ts
function startPolling(name: string): void {
  let runs = 0;
  // Le minuteur s'arrête lui-même au troisième tour.
  const poll = setInterval(() => {
    runs += 1;
    console.log(`${name} poll ${runs}`);
    if (runs === 3) clearInterval(poll);
  }, 50);
}

startPolling("jobs");
const cancelled = setTimeout(() => console.log("never"), 10);
clearTimeout(cancelled);
// unref : le programme n'attend pas ce minuteur.
setInterval(() => console.log("heartbeat"), 60000).unref();
```

Rust généré :

```rust
fn start_polling(name: &str) {
    let mut runs = 0;
    // Le minuteur s'arrête lui-même au troisième tour.
    let _poll = {
        let name = name.to_string();
        crate::RustTsTimer::new().interval(std::time::Duration::from_millis(50), move |poll| {
            runs += 1;
            println!("{name} poll {runs}");
            if runs == 3 {
                poll.clear();
            }
        })
    };
}

let cancelled = crate::RustTsTimer::new().timeout(std::time::Duration::from_millis(10), move |_| {
    println!("never");
});
cancelled.clear();
// unref : le programme n'attend pas ce minuteur.
crate::RustTsTimer::new().interval(std::time::Duration::from_millis(60000), move |_| {
    println!("heartbeat");
}).unref();
```

- Chaque minuteur est une tâche Tokio. Un programme qui utilise des minuteurs démarre Tokio, même s'il n'est pas async, et attend à la fin de `main` ses minuteurs en cours, comme Node.js. Les minuteurs `unref()` ne le retiennent pas ; `ref()` le retient de nouveau. Cela vaut aussi pour les minuteurs d'un module importé.
- Le rappel reçoit une copie des constantes et des variables jamais modifiées (`let name = name.to_string();`). Il peut modifier une variable que lui seul utilise ensuite (`runs`). Les autres cas sont refusés avec un message : une variable modifiée lue après la création du minuteur ou par un autre rappel, ou un minuteur créé dans une boucle qui modifie une variable capturée. Les constantes de module ne sont pas copiées.
- Le rappel peut arrêter son propre minuteur (`clearInterval(poll)` devient `poll.clear()`). Un minuteur gardé dans une variable `T | undefined` est arrêté par `crate::rust_ts_clear_timer(t)`.
- Un rappel async (`setTimeout(async () => { ... }, ms)`, ou une fonction async donnée par son nom) s'exécute jusqu'au bout. Les tours d'un `setInterval` async se chevauchent, comme dans Node.js ; ils ne peuvent donc pas modifier une variable capturée.
- Le délai vaut au moins 1 ms, comme dans Node.js. Les minuteurs sont écrits dans `rust_ts/timers.rs`.
- Ne sont pas encore pris en charge : les arguments après le délai, et un état partagé modifié par plusieurs rappels.

Essaie `rust-ts run examples/promises.ts`. Le même programme tourne sous Node.js avec `node --import tsx examples/async/run.mjs examples/promises.ts`. `examples/http/dashboard.ts` charge ses chiffres ensemble dans des routes Express ; `tests/promises.test.ts` compare les deux exemples à Node.js.

#### Générateurs asynchrones et for await

```ts
// Chaque page n'est demandée que lorsque la boucle veut la suite.
async function* allOrders(pages: int, size: int): AsyncGenerator<Order> {
  for (let page = 0; page < pages; page++) {
    const orders = await fetchPage(page, size);
    for (const order of orders) yield order;
  }
}

async function* ordersOf(customer: string, orders: AsyncGenerator<Order>): AsyncGenerator<Order> {
  for await (const order of orders) {
    if (order.customer !== customer) continue;
    yield order;
  }
}

for await (const order of ordersOf("bob", allOrders(3, 4))) {
  spent += order.total;
}
```

Rust généré (extrait) :

```rust
fn all_orders(pages: i32, size: i32) -> RustTsStream<Order> {
    RustTsStream::new(move |rust_ts_yield| async move {
        for page in 0..pages {
            let orders = fetch_page(page, size).await;
            for order in orders.iter() {
                rust_ts_yield.send(order.clone()).await;
            }
        }
    })
}

let mut __stream = orders_of(String::from("bob"), all_orders(3, 4));
while let Some(order) = __stream.next().await {
    spent += order.total;
}
```

- Un générateur `async function*` déclare son type de retour `AsyncGenerator<T>`. Il devient une fonction Rust qui renvoie un `RustTsStream<T>`. Comme en JavaScript, le corps ne s'exécute qu'à la première demande de valeur, et chaque `yield` le met en pause jusqu'à la demande suivante.
- Une expression génératrice peut être synchrone ou asynchrone, par exemple `const lire = async function* (n: int): AsyncGenerator<int> { yield n; };`. Chaque appel crée un itérateur indépendant. Les expressions locales peuvent lire des paramètres et des constantes. Annote le type des variables capturées si le compilateur ne peut pas le déduire d'un littéral. Les écritures sur ces variables sont refusées.
- `for await (const x of flux)` lit les valeurs une à une, dans une fonction async. Un `break` ou un `return` arrête la boucle : le générateur ne calcule pas les valeurs suivantes. Un générateur peut lire un autre flux, ce qui forme un pipeline.
- Les paramètres d'un générateur lui appartiennent : son corps vit plus longtemps que l'appel. Un `return;` dans le générateur le termine. Un `try`/`catch` dans son corps peut entourer un `yield`.
- `RustTsStream` est écrit dans `rust_ts/stream.rs`, sans dépendance autre que Tokio.
- Une méthode d'instance `async *steps(): AsyncGenerator<int>` crée un générateur dès l'appel à `objet.steps()`. Utilise `for await` ou `await it.next()` pour le faire avancer.
- Les méthodes `static *` et `static async *` s'appellent directement sur la classe. Dans leur corps, `this.methode()` appelle une méthode statique de la classe qui déclare le générateur. Le compilateur ne prend pas en charge `this` comme valeur autonome dans ces méthodes.
- Une boucle `for await` peut déstructurer les valeurs reçues, par exemple `for await (const [id, nom] of paires())` ou `for await (let { label: texte, count } of lignes())`. Pour un tableau de longueur variable, chaque indice lu doit exister.
- Restent hors périmètre les erreurs qui sortent d'un générateur vers un `try` de l'appelant et `for await` sur un tableau de promesses.

Essaie `rust-ts run examples/asyncStreams.ts`. Le même programme tourne sous Node.js avec `node --import tsx examples/async/run.mjs examples/asyncStreams.ts`, et `tests/asyncStreams.test.ts` compare les deux sorties.

### Performances mesurées

Le dossier [bench/](bench) contient sept programmes, écrits en TypeScript et réécrits à la main en Rust. Les deux versions sont compilées avec les mêmes options et doivent afficher le même résultat.

| Programme | Contenu | rust-ts | Rust | Rapport | Node.js |
|---|---|---:|---:|---:|---:|
| [arrays](bench/arrays.ts) | produit de matrices, `filter`/`map`/`reduce`, tri, recherche | 301 ms | 296 ms | 1,02 | 2138 ms |
| [json](bench/json.ts) | lecture d'un JSON typé | 286 ms | 291 ms | 0,98 | 397 ms |
| [maps](bench/maps.ts) | comptage de mots et de nombres | 222 ms | 218 ms | 1,02 | 508 ms |
| [nbody](bench/nbody.ts) | calculs en `double` sur des objets | 146 ms | 149 ms | 0,98 | 462 ms |
| [numbers](bench/numbers.ts) | nombres premiers et suites d'entiers | 146 ms | 144 ms | 1,01 | 432 ms |
| [objects](bench/objects.ts) | classes et arbres | 245 ms | 243 ms | 1,01 | 396 ms |
| [text](bench/text.ts) | construction, découpage et remplacement de texte | 271 ms | 268 ms | 1,01 | 286 ms |

Un rapport de 1 signifie la même vitesse que le Rust écrit à la main. Ces mesures viennent d'une seule machine et varient de quelques pour cent d'un lancement à l'autre.

Pour refaire les mesures (environ une minute, sans autre programme lourd en même temps) :

```powershell
npm run bench
npm run bench -- text maps
npm run bench -- --save
```

La commande échoue si un programme dépasse de plus de 5 % le temps du Rust écrit à la main. `--save` réécrit [bench/RESULTS.md](bench/RESULTS.md).

#### Serveur HTTP

`npm run bench:http` compare [un petit serveur Express](bench/http/server.ts) compilé par rust-ts, [le même écrit à la main avec Axum](bench/http/rust/server.rs) et Express sous Node.js, en requêtes par seconde :

| Route | rust-ts | Axum | Rapport | Node.js |
|---|---:|---:|---:|---:|
| texte | 57 628 | 62 142 | 0,96 | 10 882 |
| un objet JSON | 36 922 | 38 164 | 0,96 | 8 620 |
| 100 objets JSON | 34 024 | 34 364 | 0,98 | 5 778 |
| corps JSON reçu | 37 150 | 38 920 | 0,95 | 6 668 |
| fichier lu avec `await` | 11 896 | 11 786 | 0,98 | 4 718 |

Ici, un rapport de 0,96 signifie 4 % de requêtes en moins que le serveur Axum. Node.js exécute le JavaScript sur un seul cœur, alors que les deux autres les utilisent tous. Le générateur de charge tourne sur la même machine : ces nombres servent à comparer les serveurs entre eux. La commande échoue au-delà de 10 % d'écart, car la mesure varie davantage que pour les programmes. PostgreSQL, les WebSockets et l'envoi de fichiers ne sont pas mesurés.

### Compilation rapide et cache

`--dev` désactive les optimisations et active les assertions de débogage et les vérifications de dépassement entier. Sans cette option, `build` et `run` compilent en release avec les optimisations habituelles. Les deux profils acceptent `--native` et vérifient les contrats.

À chaque appel, le compilateur régénère le Rust et interroge la version de `rustc`. Il réutilise l’exécutable si son empreinte, le Rust généré (imports compris), les versions des compilateurs et les options correspondent. Les empreintes sont dans `~/.cache/rust-ts/build-v1`. Si ce dossier est inaccessible ou si le binaire a changé, la compilation reprend. Pour conserver les deux profils, donne-leur des chemins distincts avec `-o`.

Les programmes qui passent par Cargo (async, fetch, Express, PostgreSQL) partagent le dossier `target` de `~/.cache/rust-ts/cargo-v1` : Tokio, Axum ou SQLx ne se compilent qu'une fois. Un verrou fait passer ces builds l'un après l'autre, y compris entre plusieurs processus.

## Tests intégrés

Déclare les tests à la racine d’un fichier `.ts`. Chaque test possède un nom unique dans le fichier et une fonction fléchée synchrone sans paramètre. `assert` accepte une condition booléenne et un message facultatif.

```ts
import { add } from "./math";

test("addition", () => {
  const result = add(2, 3);
  assert(result === 5, `Résultat inattendu ${result}`);
});
```

Essaie les trois tests de [checks.ts](examples/modules/checks.ts) depuis la racine du projet.

```sh
rust-ts test examples/modules/checks.ts
rust-ts test examples/modules/checks.ts -- --list
rust-ts test examples/modules/checks.ts -- cart --nocapture
```

- Sans chemin ou avec un dossier, la commande cherche récursivement les appels à `test` et exécute chaque fichier concerné une seule fois. Elle ignore les chemins cachés, `node_modules` et les fichiers de déclarations `.d.ts`.
- Avec un fichier, elle inclut les tests des modules importés. Les arguments placés après `--` sont transmis au lanceur Rust. Utilise `--list` pour voir les noms générés avant de choisir un filtre.
- Chaque test devient une fonction Rust `#[test]`. La commande utilise `rustc --test`, active les contrôles de débordement et place ses fichiers dans un dossier temporaire. Elle laisse les sorties de `build` intactes.
- Un échec d’assertion interrompt le test concerné. Les autres tests continuent. Le code de sortie est non nul si une compilation ou un test échoue, ou si aucune suite n’est trouvée.

La commande `rust-ts run` exécute le programme normal. Pour tester le compilateur lui-même, utilise `npm test`.

## Modules locaux

Un fichier importé sans `namespace` reçoit automatiquement un nom de module dérivé du fichier. Pour choisir ce nom, regroupe les fonctions dans un `namespace`.

```ts
namespace Shipping {
  export function withShipping(subtotal: int): int {
    return subtotal + 5;
  }
}

console.log(Shipping.withShipping(30)); // 35
```

Le compilateur génère `mod shipping` et appelle `crate::shipping::with_shipping`. Les fonctions sans `export` restent privées. Pour partager le namespace entre fichiers, écris `export namespace Shipping` puis `import { Shipping as Delivery } from "./pricing"` dans le fichier appelant.

Essaie `rust-ts run examples/modules/namespaces.ts`. L’exemple combine les deux modes et affiche `33`. Cette première version accepte les fonctions autonomes dans un bloc unique, sans imbrication, fusion de déclarations ni accès aux variables ou imports du fichier parent.

### Imports directs

Place les fonctions partagées dans un fichier et marque les déclarations accessibles depuis les autres fichiers avec `export`.

**math.ts**

```ts
export function add(a: int, b: int): int {
  return a + b;
}
```

**main.ts**

```ts
import { add } from "./math";

console.log(add(10, 20)); // 30
```

Lance `rust-ts run main.ts` depuis ce dossier. Le compilateur résout les chemins à partir du fichier qui contient l’import. Il regroupe les modules dans un unique `main.rs` avec `mod math` et `use crate::math::add`. Les commandes `rust-ts main.ts` et `rust-ts build main.ts` utilisent les mêmes dépendances.

L’exemple [modules/main.ts](examples/modules/main.ts) importe une fonction sous un autre nom et une interface avec `type`. Son module [invoice.ts](examples/modules/invoice.ts) partage [math.ts](examples/modules/math.ts) avec le point d’entrée. Le programme affiche `Subtotal 30` puis `With shipping 35`.

- Les chemins commencent par `./` ou `../`. Un chemin sans extension cherche d’abord `nom.ts`, puis `nom/index.ts`. Un chemin en `.js` correspond au source `.ts`.
- Les imports nommés couvrent les fonctions, namespaces, classes, interfaces, enums et unions exportées. Les alias sont disponibles pour les fonctions et les namespaces. Les types conservent leur nom d’origine.
- Réserve `main` au fichier d’entrée. Les dépendances peuvent déclarer des fonctions et des types privés et exécuter des expressions au chargement. Place les variables modifiées et les structures de contrôle dans des fonctions. Les constantes de niveau supérieur sont permises (voir [Constantes de module](#constantes-de-module)).
- Le compilateur signale les cycles, les symboles non exportés et les fichiers manquants. `import * as` et les réexportations sont décrits dans [Imports d’espace de noms et réexportations](#imports-despace-de-noms-et-réexportations). Les imports par défaut et `export const` servent aux routers et contrôleurs Express (voir [Express en plusieurs fichiers](#express-en-plusieurs-fichiers)) et aux [constantes de module](#constantes-de-module).
- `--ast` affiche les imports du fichier demandé. La vérification formelle avec `verify` reste limitée aux programmes autonomes dans un seul fichier.

### Imports d’espace de noms et réexportations

Tu peux importer tout un module sous un nom, et lire ses membres à travers ce nom :

```ts
import * as shapes from "./index";

const origin: shapes.Point = { x: 1, y: 2 };
const rect = new shapes.Rect(origin, 3, 4);
console.log(shapes.distance(origin, rect.corner(shapes.Corner.BottomRight)));
```

Le compilateur remplace l’espace de noms par les imports nommés des membres que le fichier lit. Le Rust contient donc `use crate::geometry::Point;`, comme avec `import { Point }`. Si le fichier utilise déjà le nom d’un membre, la fonction ou la constante est importée sous un alias (`shapes.distance` devient `use crate::geometry::distance as shapes_distance;`). Un type ne prend pas d’alias : renomme l’un des deux. L’espace de noms se lit seulement par ses membres. `const m = shapes;` et `shapes["distance"]` sont refusés. `import * as path from "node:path"` fonctionne aussi, comme `import { join } from "node:path"`.

Un module peut redonner les noms d’un autre module :

```ts
// index.ts : le « barrel » du dossier
export * from "./geometry";
export { shout as loud, SEPARATOR } from "./text";
export { line, label } from "./report";
```

`export { label };` exporte une déclaration du fichier, ou redonne un nom importé. Le fichier qui importe `loud` depuis `./index` l’importe en Rust depuis le module qui le déclare : `use crate::text::shout as loud;`. Un module qui ne fait que réexporter ne produit aucun module Rust. `export *` ne redonne pas l’export par défaut, comme en JavaScript.

Essaie `rust-ts run examples/barrel/main.ts`. Le programme affiche les mêmes lignes que Node.js. `export * as ns from` et l’export d’une déclaration sous un autre nom (`export { f as g };`) restent refusés.

### Packages TypeScript et initialisation

Essaie `rust-ts run examples/packages/main.ts --dev`. Ce package privé utilise son propre nom dans les imports. Son [package.json](examples/packages/package.json) expose deux entrées via `exports`.

```ts
import { subtotal } from "@demo/cart";
import { withShipping } from "@demo/cart/fees";

console.log("Total", withShipping(subtotal(12, 2)));
```

Les deux modules exécutent `import "./setup"`. Le programme affiche une seule fois `Cart ready`, puis `Total 29`. Chaque dépendance s’initialise avant son importateur, dans l’ordre des imports, une fois par processus. Les imports exclusivement typés (`import type`) ne déclenchent aucune initialisation.

Pour un package installé dans `node_modules`, `oxc-resolver` suit les entrées publiques de `exports` (conditions `node`, `import` et repli `default`), ou cherche `main` puis `index.ts` en l’absence de `exports`. L’entrée doit être un fichier `.ts` compatible avec le langage. Les fichiers JavaScript, les déclarations `.d.ts` et les modules intégrés comme `node:fs` restent hors périmètre.

### Constantes de module

Une constante de niveau supérieur que lisent des fonctions, des méthodes ou d'autres modules devient un `static` Rust. C'est le cas des réglages d'un module de configuration ou d'un modèle exporté en une seule instance, comme dans un backend Node.js :

**config.ts**

```ts
export interface Settings {
  name: string;
  pageSize: int;
}

console.log("config: loaded");

// Créée à l'évaluation du module, avant les modules qui l'importent.
export const settings: Settings = { name: "library", pageSize: 2 };
```

**models/books.ts**

```ts
import { settings } from "../config";

export interface Book {
  title: string;
  year: int;
}

// Les années avant celle-ci sont des classiques.
const classicBefore = 1980;

class BookModel {
  private books: Book[] = [{ title: "Dune", year: 1965 }, { title: "Neuromancer", year: 1984 }];

  async firstPage(): Promise<Book[]> {
    return this.books.slice(0, settings.pageSize);
  }

  async classics(): Promise<Book[]> {
    return this.books.filter(b => b.year < classicBefore);
  }
}

// Une seule instance pour tout le programme (module.exports = new BookModel()).
export default new BookModel();
```

Le fichier qui importe `books` appelle ses méthodes : `await books.firstPage()`. Le compilateur génère :

```rust
// Les années avant celle-ci sont des classiques.
const CLASSIC_BEFORE: i32 = 1980;
pub(crate) static BOOK_MODEL: LazyLock<BookModel> = LazyLock::new(|| BookModel::new());

pub async fn first_page(&self) -> Vec<Book> {
    let settings = &*crate::config::SETTINGS;
    // ...
}
```

- Les littéraux numériques, booléens et chaînes deviennent des `const` (`const SEPARATOR: &str = ", ";`), comme les calculs de littéraux (`const WINDOW_MS = 15 * 60 * 1000;`). Les autres valeurs deviennent des `static LazyLock<T>`, exportés en `pub(crate)` quand le module les exporte. `export default new BookModel()` donne le static `BOOK_MODEL`.
- Chaque fonction, méthode ou handler qui lit une constante commence par `let settings = &*SETTINGS;`. Le corps garde le nom TypeScript. Une constante déjà écrite en majuscules se lit directement quand c'est un `const` (`MAX`), sinon son static prend le nom `NAMES_STATIC`.
- Les constantes sont créées au démarrage, dans l'ordre où Node.js évalue les modules : chaque dépendance avant son importateur, à la position de la déclaration dans le module. Les `console.log` du chargement s'affichent donc dans le même ordre que sous Node.js.
- Le fichier qui importe un modèle reçoit aussi les types que ses méthodes renvoient. Une application Express peut envoyer ces interfaces avec `res.json`.
- Annote le type d'une constante quand l'inférence ne le trouve pas, par exemple `const names: string[] = [];`.
- Les variables modifiées (`let` de niveau supérieur lu par une fonction, tableau partagé que modifie un handler et que lit une autre fonction) restent refusées. Les variables que seul le code de niveau supérieur lit restent des variables locales de `main`.
- Un objet d'une constante, rangé ailleurs puis modifié, est refusé ([constantCopies.ts](examples/constantCopies.ts)) : après `let l = [...PLANS]`, `l[0].price = 12` donne l'erreur « this changes a value that `l` and `PLANS` share, and `PLANS` would keep the old one ». En JavaScript, la constante changerait aussi, pour tout le programme. Copie l'objet exprès : `PLANS.map(p => ({ ...p }))`, ou `structuredClone(PLANS)`. Ajouter, retirer ou trier des éléments de `l` reste permis. Le refus vaut même si rien ne relit la constante ensuite.
- Une constante peut contenir des fonctions ([keptCallbacks.ts](examples/keptCallbacks.ts)) : `const regles: Regle[] = [{ ok: n => n > 1 }]`. En Rust, leur type devient `Box<dyn Fn(i32) -> bool + Send + Sync>`, car tous les threads peuvent lire une constante. Si une autre fonction stockée du programme lit un `Rc`, la constante est refusée avec un message.
- Une classe, une interface ou un enum peut porter le nom d'un type de Rust (`Box`, `Option`, `Vec`, `Result`...). Le nom devient `Box_` dans le code généré, seulement si ce code a besoin du `Box` de Rust. Les messages d'erreur gardent ton nom.
- Une méthode d'interface peut renvoyer une fonction ([interfaceFunctions.ts](examples/interfaceFunctions.ts)) : `prepare(rate: int): (price: int) => int` devient `fn prepare(&self, rate: i32) -> Box<dyn Fn(i32) -> i32>`. Les objets peuvent alors rester dans une liste `Step[]`.
- `let a = 0; a = n;` ne donne plus d'avertissement de rustc : la première valeur n'est jamais lue, et le code généré écrit `let a: i32; a = n;`.

Essaie `rust-ts run examples/constants/main.ts`. Le même programme tourne sous Node.js avec `node --import tsx examples/async/run.mjs examples/constants/main.ts`. Les deux affichent `config: loaded`, `books: loaded`, `library: 3 books`, `Dune, Neuromancer`, puis `classics: 1`. L'application [http/library/server.ts](examples/http/library/server.ts) partage le même genre de modèle entre ses contrôleurs et une fonction du fichier d'entrée. `tests/moduleConstants.test.ts` compare les deux exemples à Node.js.

### Arguments et chemins Node.js

```sh
rust-ts run examples/cli/paths.ts --dev -- "docs/../mon fichier.md" ".env"
```

Le même [exemple](examples/cli/paths.ts) fonctionne sous Node.js avec `node --import tsx examples/cli/paths.ts "docs/../mon fichier.md" ".env"`. Le binaire compilé utilise la bibliothèque standard Rust.

```ts
import { basename, resolve } from "node:path";

const args = process.argv.slice(2);
for (const arg of args) console.log(basename(arg), resolve(arg));
```

Les arguments utilisateur commencent à l’indice 2. Dans le binaire natif, les deux premières positions contiennent le chemin de l’exécutable. Lis `process.argv` comme un tableau en lecture seule. Vérifie sa longueur avant un accès par indice, car un indice hors limites déclenche une panique Rust. Les arguments non valides en Unicode sont convertis avec des caractères de remplacement.

Les imports nommés de `node:path` et `path` acceptent les alias. Les opérations suivent les conventions du système hôte et ne nécessitent pas que le fichier existe.

| Fonction | Arguments | Résultat |
| --- | --- | --- |
| `basename`, `dirname`, `extname`, `normalize` | Une chaîne | `string` |
| `isAbsolute` | Une chaîne | `boolean` |
| `join`, `resolve` | Zéro ou plusieurs chaînes | `string` |

Les variantes `path.posix` et `path.win32`, le suffixe facultatif de `basename` et les chemins Windows relatifs à un autre lecteur restent hors du sous-ensemble testé.

### Dossier du module, système et empreintes SHA-2

`__dirname` et `import.meta.dirname` donnent le chemin absolu du dossier du fichier TypeScript qui les utilise. Le compilateur inscrit ce chemin dans le binaire pour chaque module. Déplacer l’exécutable ne change donc pas le chemin. Évite ces expressions si le binaire distribué doit rester indépendant des dossiers de la machine de compilation.

Les imports nommés, par défaut et par espace de noms de `node:os` et `os` donnent accès à `platform()`, `arch()`, `type()`, `endianness()`, `homedir()`, `tmpdir()`, `availableParallelism()` et `EOL`. Ces opérations utilisent la bibliothèque standard Rust.

```ts
import { createHash } from "node:crypto";

const hash = createHash("sha256");
hash.update("café ");
console.log(hash.update("🌍").digest("hex"));
```

`createHash` accepte les algorithmes littéraux `sha224`, `sha256`, `sha384` et `sha512`. Chaque appel à `update` ajoute une chaîne UTF-8 ou un `Buffer` au même calcul. `digest()` renvoie un `Buffer`. Avec `"hex"`, `"base64"` ou `"base64url"`, le résultat est une chaîne. Un nouvel appel à `update` ou `digest` après la finalisation déclenche une erreur que `try/catch` peut intercepter.

Voir [builtins.ts](examples/cli/builtins.ts) et les comparaisons avec Node.js dans [nodeBuiltins.test.ts](tests/nodeBuiltins.test.ts).

### Lire un fichier UTF-8 et décoder du JSON

Depuis la racine du dépôt, les deux commandes suivantes exécutent le même [compteur de mots](examples/cli/words.ts). Elles affichent `Kinshasa 6` avec [document.json](examples/cli/document.json).

```sh
rust-ts run examples/cli/words.ts --dev -- examples/cli/document.json
node --import tsx examples/cli/words.mjs examples/cli/document.json
```

```ts
import { readFile } from "node:fs/promises";

interface Document {
  displayName: string;
  text: string;
}

async function main(): Promise<void> {
  const source = await readFile("examples/cli/document.json", "utf8");
  const document: Document = JSON.parse(source);
  console.log(document.displayName);
}
```

- `readFile` prend un chemin de type `string` et l’encodage littéral `"utf8"` ou `"utf-8"`. Les chemins relatifs partent du répertoire courant. Les octets UTF-8 invalides deviennent `�`. Les imports nommés depuis `node:fs/promises` et `fs/promises` acceptent les alias.
- Les fonctions synchrones de `node:fs` (ou `fs`) sont disponibles ([fileSystem.ts](examples/fileSystem.ts)) : `existsSync`, `readFileSync`, `writeFileSync`, `appendFileSync`, `mkdirSync`, `readdirSync`, `statSync`, `unlinkSync`, `rmSync`, `copyFileSync` et `renameSync`. Elles utilisent la bibliothèque standard de Rust. `readFileSync(path, "utf8")` renvoie un texte, `readFileSync(path)` un `Buffer`. `statSync(path)` donne `size` (un `long`), `mtimeMs`, `isFile()` et `isDirectory()`. Leurs erreurs ont le message et le `code` de Node.js, et un `try` les attrape. Les options s'écrivent dans l'appel : `mkdirSync(path, { recursive: true })`, `rmSync(path, { recursive: true, force: true })`. Dans un serveur, ces fonctions bloquent un thread, comme elles bloquent Node.js : préfère `readFile` dans une route.
- `JSON.parse` attend une chaîne et un type de résultat explicite. Serde accepte les nombres, booléens, chaînes, tableaux et interfaces de données locales, y compris les champs imbriqués et facultatifs. Les clés conservent leur orthographe TypeScript. Les champs supplémentaires sont ignorés. Le binaire vérifie la structure à l’exécution, contrairement aux annotations TypeScript seules.
- Le type s'écrit aussi avec `as` ([typedValues.ts](examples/typedValues.ts)) : `JSON.parse(text) as Document`, `(await response.json()) as User`, `{ id: 1, name } as User`, `[] as User[]`. Les champs sont vérifiés, même là où TypeScript accepte un objet incomplet.
- `JSON.stringify(valeur)` et `JSON.stringify(valeur, null, 2)` écrivent le même texte que Node.js ([jsonText.ts](examples/jsonText.ts)) : textes, nombres, booléens, dates, tableaux, tuples, Records, interfaces locales et littéraux objets. Une liste d'objets n'a pas besoin d'interface : `JSON.stringify(items.map(i => ({ id: i.id })))`. Un champ optionnel absent est omis. Sont refusés avec un message : une `Map` ou un `Set`, une classe, une union, un `bigint`, une valeur optionnelle seule et une fonction de remplacement.
- Une erreur de lecture affiche `error: cannot read file` sur stderr. Un JSON mal formé ou incompatible avec le type attendu affiche `error: invalid JSON`. Le binaire termine avec le code 1. Le [lanceur Node](examples/cli/words.mjs) appelle `main` et adapte les erreurs de lecture et de syntaxe au même format. Dans un bloc `try`, ces erreurs arrivent au `catch` avec le nom et le message de Node.js : voir [try/catch](#erreurs-et-trycatch).
- La compilation utilise Cargo. Pour conserver les artefacts, lance `rust-ts cargo examples/cli/words.ts`. Un manifeste personnalisé doit activer `rt` et `fs` pour Tokio, `derive` pour Serde et inclure `serde_json`.

### Contrôler les allocations

Dans un module autonome, placez `@globalAllocator` sur la première déclaration. [allocations.ts](examples/allocations.ts) mesure les demandes d’allocation entre deux appels à `allocationCount()`.

| Annotation | Comportement |
| --- | --- |
| `@globalAllocator("system")` | Utilise explicitement l’allocateur système. |
| `@globalAllocator("counting")` | Compte les demandes d’allocation du processus, y compris celles des autres threads et les demandes échouées. |
| `@globalAllocator("bump", 4096)` | Réserve 4 096 octets pour un programme `@noStd`. L’alignement maximal est de 64 octets. Les blocs ne sont jamais récupérés individuellement. |

`new Arena<int>(16)` réserve une fois de la place pour 16 valeurs `Copy`. `alloc(value)` renvoie un indice et `read(index)` lit la valeur. `reset()` invalide tous les indices et réutilise la réservation. Les indices numériques peuvent ensuite désigner de nouvelles valeurs. Un dépassement de capacité ou un indice hors limites provoque une panique.

`leakStatic<u32>(42)` renvoie une `StaticRef<u32>` en lecture seule. `read()` copie la valeur. La mémoire reste volontairement allouée jusqu’à la fin du programme. Réservez cette opération aux données permanentes.

```sh
rust-ts examples/allocations.ts --allocations
rust-ts build examples/embeddedHeap.ts --target thumbv7em-none-eabi -o heap.elf
```

Le rapport JSON repère des opérations susceptibles d’allouer dans le Rust généré, avec numéro de ligne, opération et code. Cette recherche statique peut manquer des appels indirects et signaler des opérations qui réutilisent leur capacité. Utilisez le compteur pour mesurer une exécution précise.

### Compiler sans bibliothèque standard pour ARM et RISC-V

[embedded.ts](examples/embedded.ts) montre un programme autonome sans allocation dynamique. Placez `@noStd` sur la première déclaration et `@entry` sur une seule fonction sans argument qui retourne `void`. Le symbole C `_start` appelle cette fonction puis attend dans une boucle. Le gestionnaire de panique appelle la fonction facultative `@panicHandler` avant d’entrer dans la même forme de boucle.

```sh
rustup target add thumbv7em-none-eabi riscv32imac-unknown-none-elf
rust-ts build examples/embedded.ts --target thumbv7em-none-eabi -o arm.elf
rust-ts build examples/embedded.ts --target riscv32imac-unknown-none-elf -o riscv.elf
rust-ts cargo examples/embedded.ts -o firmware
cargo build --manifest-path firmware/Cargo.toml --release --target thumbv7em-none-eabi
```

Chaque fonction `@interrupt` expose un symbole C portant son nom. Le démarrage matériel, la pile, le placement en mémoire et le raccordement à la table des vecteurs ou au répartiteur de traps dépendent de la carte. Les ELF génériques servent à vérifier la compilation avant cette intégration.

Dans un bloc `unsafe` justifié, `new Volatile<u32>(ptr)` accepte un `MutPtr<u32>` valide ou une adresse matérielle alignée de type `usize`. Les méthodes `read()` et `write(value)` utilisent des accès volatils. Vérifiez auprès du fabricant les adresses, les largeurs et les droits d’accès du périphérique. Les opérations volatiles ne garantissent aucune synchronisation entre threads ou interruptions.

Le mode embarqué accepte un module synchrone autonome. Il utilise `core` et importe `alloc` si nécessaire. Les types alloués nécessitent un allocateur global fourni par la plateforme. Préférez `FixedArray` pour un stockage de taille connue.

### Calculer sur quatre valeurs avec SIMD

Sur Rust stable, `f32x4.of(a, b, c, d)` regroupe quatre flottants de 32 bits. `f32x4.splat(x)` répète la même valeur quatre fois. Les méthodes `add`, `sub` et `mul` calculent composante par composante. `lane` prend un indice littéral de 0 à 3. Cargo ajoute la bibliothèque `wide` pour ces vecteurs.

```ts
// SAFETY: Les quatre composantes sont initialisées et l’indice 2 est valide.
unsafe(() => {
  const values = f32x4.of(1, 2, 3, 4);
  const doubled = values.mul(f32x4.splat(2));
  console.log(doubled.lane(2)); // 6
});
```

[simd.ts](examples/simd.ts) compare ce calcul aux instructions SSE sur x86-64. L’import `import { X86_64 } from "rust:std/arch/x86_64"` expose `addPs`, `subPs` et `mulPs`. Sur cette même architecture, `asmU32("add", a, b)` accepte les opérations littérales `"add"`, `"sub"` et `"xor"` avec deux opérandes `u32`. Les résultats sont calculés modulo 2³². Chaque opération SIMD ou assembleur exige un bloc `unsafe` précédé d’un commentaire `// SAFETY:`.

### Échanger des octets avec TCP et UDP

[nativeSockets.ts](examples/nativeSockets.ts) utilise les sockets bloquantes de `std::net` sur la cible Rust. Lancez `rust-ts run examples/nativeSockets.ts` pour tester les deux protocoles sur la boucle locale. Avec `127.0.0.1:0`, le système choisit le port. `localAddress()` renvoie l’adresse retenue et `using` ferme la socket en fin de bloc.

| Protocole | Opérations |
| --- | --- |
| TCP | `tcpListen(address)`, `accept()`, `tcpConnect(address)`, `peerAddress()`, `writeAll(bytes)`, `readExact(count)` |
| UDP | `udpBind(address)`, `sendTo(bytes, address)`, `receive()`, `receiveFrom()` |

Les données sont des `Uint8Array`. En UDP, `const [data, from] = socket.receiveFrom()` récupère aussi l’adresse à laquelle répondre. En TCP, `readExact` attend le nombre d’octets demandé. Sur une connexion TCP ou une socket UDP, `setReadTimeout(ms)` fixe un délai de lecture strictement positif. Ce délai ne couvre ni la connexion ni `accept()`. Une erreur réseau, une expiration ou une fin de flux prématurée provoque une panique.

### Interroger le système avec libc

[libc.ts](examples/libc.ts) utilise `libc.getpid()` et `libc.isatty(fd)` dans un bloc `unsafe` justifié. Le second appel accepte uniquement les descripteurs standard ouverts `0`, `1` et `2`. Sa valeur est non nulle pour un terminal. Sous Windows ces numéros désignent les flux de la bibliothèque C et se distinguent des `HANDLE` renvoyés par `file.descriptor()`.

### Lire un fichier mappé en mémoire

Sur la cible Rust, `openReadOnly(path)` ouvre un fichier en lecture seule. `file.size()` donne sa taille en octets. `file.descriptor()` renvoie un descripteur Unix ou un `HANDLE` Windows sous forme de `usize`. Ce numéro est emprunté. Ne le fermez pas séparément et ne l’utilisez plus après la fermeture du fichier.

Dans [mappedFiles.ts](examples/mappedFiles.ts), `using` libère automatiquement la vue puis ferme le fichier. La vue lit les octets directement, sans copier le fichier dans un tableau.

```ts
using file = openReadOnly("examples/cInterop.h");
// SAFETY: Le fichier reste inchangé pendant toute la durée de vie de la vue.
unsafe(() => {
  using view = file.mapReadOnly();
  if (view.byteLength() > 0) console.log(view.byteAt(0));
});
```

Le mappage exige un bloc `unsafe` justifié. Garantissez qu’aucun autre accès ne modifie ou ne tronque le fichier tant que la vue existe. Une erreur d’ouverture ou de mappage, ou un indice hors limites, provoque une panique. Cargo ajoute `memmap2` pour les vues mappées.

### Attendre un signal système

Dans une fonction asynchrone, `await waitForSignal("SIGINT", 5000)` attend Ctrl+C pendant cinq secondes. La valeur vaut `true` si le signal arrive et `false` si le délai expire. Le nom du signal doit être une chaîne littérale et le délai un entier en millisecondes. Lancez [signals.ts](examples/signals.ts) avec `rust-ts run examples/signals.ts`.

| Signal | Plateformes |
| --- | --- |
| `SIGINT` | Windows et Unix |
| `SIGBREAK` | Windows uniquement |
| `SIGTERM` | Unix uniquement |

Le programme Rust utilise Tokio. Sous Unix, après la première écoute, le gestionnaire du signal reste installé même si le délai expire. Si le programme continue, prévoyez une nouvelle attente pour traiter les signaux suivants. La version Node.js retire son écouteur après réception ou expiration.

### Exécuter un processus enfant

`runProcess(program, args?, input?)` lance un exécutable sans demander de shell, écrit le texte UTF-8 sur son entrée standard et attend sa fin. Voir [processes.ts](examples/processes.ts).

```ts
const result = runProcess("node", ["-e", "process.stdin.pipe(process.stdout)"], "bonjour");
console.log(result.status, result.ok, result.stdout);
```

`ProcessOutput` expose cinq champs en lecture seule. `stdout` et `stderr` conservent les deux sorties séparées. `ok` indique une sortie avec le code zéro. `status` vaut le code de sortie ou `-1` si aucun code n’est disponible. Consultez `error` pour les erreurs de lancement ou d’entrée-sortie. Un enfant qui termine avec le code 7 peut ainsi avoir un champ `error` vide.

L’appel est synchrone, sans délai maximal. Il conserve les sorties en mémoire et remplace les séquences UTF-8 invalides. Pour enchaîner deux commandes, passez `result.stdout` au troisième argument de la suivante. La seconde démarre après la fin de la première.

### Appeler du C et produire une bibliothèque

[cInterop.ts](examples/cInterop.ts) appelle la fonction C `abs` et expose une fonction à C. Une déclaration `declare function` demande `/** @extern("C") */`. Ajoutez `@link("nom")` dans le même commentaire si l’éditeur de liens doit charger une bibliothèque supplémentaire. Chaque appel importé exige un bloc `unsafe` justifié. Vérifiez la signature et les préconditions dans l’en-tête C.

Pour créer une bibliothèque, placez ce code dans `api.ts`.

```ts
/** @extern("C") */
export function larger(a: i32, b: i32): i32 {
  if (a > b) return a;
  return b;
}
```

```sh
rust-ts build api.ts --cdylib
rust-ts build api.ts --staticlib
```

Sous Windows, les commandes produisent `api.dll` et `api.lib`. L’option `-o` fixe le chemin de sortie. Les bibliothèques acceptent un seul module sans exécution au niveau supérieur ni dépendances Cargo. Les signatures acceptent les entiers de 8 à 64 bits, `isize`, `usize`, `f32`, `f64`, les pointeurs bruts et les retours `void`.

#### Chaînes, callbacks et en-têtes C

Dans [cStrings.ts](examples/cStrings.ts), `new CString("café")` possède les octets UTF-8 terminés par zéro. Dans un bloc `unsafe`, `greeting.asPtr()` fournit un `Ptr<i8>` en lecture seule. Gardez le propriétaire vivant pendant tous les accès. `CStr.read(ptr)` copie le texte dans une chaîne Rust. Le pointeur doit être non nul et lisible jusqu’au zéro inclus dans la même allocation. Un zéro interne à la construction ou des octets UTF-8 invalides à la lecture provoquent une panique.

Pour passer un callback à C, déclarez son type dans le prototype et fournissez une fonction nommée exportée avec la même signature. Les fermetures ne sont pas acceptées.

```ts
/** @extern("C") */
declare function apply_once(n: i32, callback: (x: i32) => i32): i32;
/** @extern("C") */
export function identity(x: i32): i32 { return x; }
// SAFETY: La bibliothèque appelle la fonction une fois avec un entier 32 bits.
unsafe(() => { console.log(apply_once(42, identity)); });
```

Cet exemple nécessite une bibliothèque qui définit `apply_once`. La commande suivante traduit les prototypes de [cInterop.h](examples/cInterop.h) en déclarations TypeScript.

```sh
rust-ts bindgen examples/cInterop.h -o declarations.ts
```

Sans `-o`, la commande écrit sur la sortie standard. Le générateur intégré accepte les prototypes simples, les entiers de largeur fixe, les flottants, les pointeurs simples et les callbacks directs. Il suppose un `int` de 32 bits et traduit `const char *` en `Ptr<i8>`. Vérifiez l’ABI de la cible avant utilisation. Les macros, les structures, les alias personnalisés, les fonctions variadiques et le prétraitement conditionnel nécessitent des déclarations manuelles.

### Utiliser des pointeurs bruts

Les opérations de [rawPointers.ts](examples/rawPointers.ts) s’exécutent sur la cible Rust. Placez un commentaire `// SAFETY:` immédiatement avant chaque bloc `unsafe(() => { ... })`. Expliquez pourquoi les accès sont valides. Le compilateur vérifie la présence de cette explication. La validité des pointeurs reste à votre charge.

```ts
// SAFETY: Le tableau reste alloué et l’écriture exclusive vise le deuxième élément initialisé.
unsafe(() => {
  let values: int[] = [10, 20];
  const p: MutPtr<int> = mutPtrOf(values);
  p.offset(1).write(42);
  console.log(p.offset(1).read());
});
```

`ptrOf` donne un pointeur en lecture seule. `offset` compte les éléments. Restez dans la même allocation et ne déréférencez jamais un pointeur nul ou situé après le dernier élément. Gardez les données alignées et initialisées, sans réallocation ni accès concurrent incompatible. Les lectures et écritures exigent des éléments `Copy`. `transmute<From, To>` accepte uniquement des types numériques de largeur fixe identique.

### Contrôler la disposition mémoire

Dans [memoryLayout.ts](examples/memoryLayout.ts), `@repr("C")` fixe l’ordre des champs selon les conventions C de la cible. `@packed` réduit l’alignement et exige des champs `Copy`. `@align(16)` impose un alignement minimal de 16 octets. Ces deux dernières annotations sont incompatibles. Pour une énumération numérique, `@repr("u8")` limite les valeurs explicites et implicites à 0–255.

Les fonctions natives `sizeOf<T>()` et `alignOf<T>()` donnent des mesures en octets sur la cible Rust. Pour initialiser une valeur plus tard dans le même bloc, utilisez une seule écriture suivie d’une seule lecture.

```ts
const slot = new MaybeUninit<u32>();
slot.write(42);
const value = slot.assumeInit();
```

La lecture doit initialiser une variable ou être renvoyée directement par `return`. Le compilateur produit une variable locale Rust sans bloc `unsafe`.

### Lire et écrire des octets avec Uint8Array et DataView

`new Uint8Array(n)` crée un tableau de `n` octets à zéro. Avec une liste ou un autre tableau d’octets, le constructeur copie les valeurs. La longueur reste fixe.

```ts
let packet = new Uint8Array(7);
const view = new DataView(packet.buffer, 1, 6);
view.setUint16(0, 0x1234);
view.setFloat32(2, -1.5, true);
console.log(view.getUint16(0), view.getFloat32(2, true)); // 4660 -1.5
console.log(packet[1], packet[2]); // 18 52
```

Les positions sont en octets et partent du début de la vue. Les méthodes `get` et `set` acceptent les formats `Int8`, `Uint8`, `Int16`, `Uint16`, `Int32`, `Uint32`, `Float32` et `Float64`. Pour les valeurs sur plusieurs octets, l’ordre par défaut est big-endian. Passe `true` en dernier argument pour lire ou écrire en little-endian.

Rust stocke le tableau dans un `Vec<u8>`. Une vue locale emprunte une tranche `&[u8]` ou `&mut [u8]` sans copier le paquet. Construis-la sur le tableau d’origine et donne le décalage et la longueur au constructeur. Pour une vue en écriture, attends sa dernière utilisation avant de relire le tableau. Passe le tableau aux fonctions et crée la vue sur place. Un accès hors limites donne une `RangeError` qu'un `try` attrape, comme dans [rangeErrors.ts](examples/rangeErrors.ts). Hors d'un `try`, il arrête le programme. Voir [binaryData.ts](examples/binaryData.ts).

Une vue se passe à une fonction (`function lire(vue: DataView): int`), qui la reçoit comme `&[u8]`, ou `&mut [u8]` si elle écrit. `new ArrayBuffer(n)` crée les octets, lus par un `DataView` ou donnés à un `Uint8Array`. En JavaScript, les deux partagent leur mémoire : rust-ts refuse donc d'utiliser le tampon après l'avoir donné au tableau. `new DataView(part.buffer, part.byteOffset, part.byteLength)` lit un `subarray`. Une vue ne peut pas être stockée dans un champ ni renvoyée. Voir [examples/byteViews.ts](examples/byteViews.ts).

### Lire des fichiers binaires avec Buffer

Sans argument d’encodage, `await readFile(path)` renvoie un `Buffer` représenté en Rust par un `Vec<u8>`. Les octets sont conservés tels quels, y compris les zéros. Pour afficher la taille et le contenu hexadécimal d’un petit fichier, lance cet [exemple](examples/cli/bytes.ts).

```sh
rust-ts run examples/cli/bytes.ts --dev -- examples/cli/document.json
```

```ts
import { Buffer } from "node:buffer";

const bytes = Buffer.from([0, 255, 65]);
console.log(bytes.length, bytes.toString("hex")); // 3 00ff41
console.log(Buffer.from("c3a9", "hex").toString()); // é
console.log(Buffer.byteLength("é🌍")); // 6
```

`Buffer` est disponible globalement ou via un import nommé sans alias. `Buffer.from` accepte une chaîne UTF-8, hexadécimale (`"hex"`), `"base64"`, `"base64url"` ou `"latin1"`, un tableau d’entiers ou un autre Buffer. La copie est indépendante. Les entiers gardent leurs huit bits de poids faible. En hexadécimal, le décodage s’arrête à la première paire invalide et ignore un dernier chiffre isolé.

`toString()` décode les octets en UTF-8 avec remplacement des séquences invalides. `toString("hex")` produit des chiffres minuscules. Les indices suivent les règles des tableaux Rust, avec une panique hors limites. `toString("base64")`, `toString("base64url")` et `toString("latin1")` donnent les mêmes textes que Node.js, et `Buffer.concat([a, b])` réunit des Buffers ([base64.ts](examples/base64.ts)). Les vues mémoire partagées restent hors périmètre.

### Requêtes HTTP avec fetch

```ts
interface Release {
  name: string;
  version: string;
  downloads: int;
}

export async function main(): Promise<void> {
  const response = await fetch(process.argv[2]);
  if (!response.ok) {
    console.error("error: HTTP", response.status);
    return;
  }
  const release: Release = await response.json();
  console.log(release.name, release.version, release.downloads);
}
```

`await fetch(url)` fait une requête GET avec un seul argument, une URL de type `string`. Le binaire utilise `reqwest` et Tokio, et la compilation passe par Cargo. La réponse expose `status`, `ok` et `url`. `await response.text()` lit le corps en UTF-8 (avec remplacement des octets invalides), et `await response.json()` le décode avec Serde dans le type déclaré, avec les mêmes règles que `JSON.parse`. Le corps ne se lit qu'une fois.

Comme en JavaScript, une réponse HTTP d'erreur (404, 500...) n'est pas une erreur : teste `response.ok` ou `response.status`. Une connexion impossible affiche `error: fetch failed`, et un corps JSON mal formé ou d'un autre type affiche `error: invalid JSON`. Dans les deux cas, le binaire termine avec le code 1, alors que Node.js lève une exception. Dans un bloc `try`, ces exceptions sont attrapées comme sous Node.js (`TypeError: fetch failed`, `SyntaxError` du JSON). Les options (`method`, en-têtes, corps de requête), `headers` et les flux restent hors périmètre. Voir [fetch.ts](examples/cli/fetch.ts) et [release.ts](examples/cli/release.ts).

### Adresses : `URL` et `URLSearchParams`

```ts
let url = new URL("/search", "https://shop.test");
url.searchParams.set("q", "café");
url.hash = "top";
console.log(url.href); // https://shop.test/search?q=caf%C3%A9#top

const params = new URLSearchParams("page=2&tag=a&tag=b");
console.log(params.get("page") ?? "1", params.getAll("tag").join());
for (const [name, value] of params) console.log(name, value);
```

- `new URL(texte)` et `new URL(texte, base)` suivent la norme WHATWG, comme Node.js, avec la bibliothèque `url` : la compilation passe alors par Cargo. `URLSearchParams` seul n'a besoin d'aucune bibliothèque.
- Un texte incorrect donne `TypeError: Invalid URL`, qu'un `try` attrape. `URL.canParse(texte, base)` répond sans erreur.
- `href`, `protocol`, `username`, `password`, `host`, `hostname`, `port`, `pathname`, `search` et `hash` se lisent et se modifient. `origin` se lit seulement. Il faut `let` pour modifier une URL ou ses paramètres.
- Modifier `url.searchParams` modifie l'URL. Garder `url.searchParams` dans une variable, changer l'URL, puis relire la variable est refusé : elle garderait les anciens paramètres.
- `new URLSearchParams(...)` prend un texte, un objet, un `Record<string, string>`, une liste de paires, une `Map` ou d'autres paramètres.
- `params.get(nom)` donne `null` en JavaScript quand le paramètre manque. Utilise `??`, `if (valeur)` ou `valeur == undefined`. `=== undefined` est refusé, car il serait toujours faux dans Node.js.
- `console.log(url)` est refusé, car Node.js affiche toutes les parties de l'objet : affiche `url.href` ou `params.toString()`.
- `import { URL } from "node:url"` est accepté. `URL.parse`, `fileURLToPath` et `return` dans `params.forEach(...)` ne le sont pas encore.

Voir [urls.ts](examples/urls.ts), comparé à Node.js par `tests/urls.test.ts`.

### Serveur HTTP avec Express

```ts
import express from "express";
import cors from "cors";
import morgan from "morgan";

interface User {
  id: int;
  name: string;
}

const users: User[] = [{ id: 1, name: "Ada" }];

const app = express();
app.use(morgan("dev"));
app.use(cors());
app.use(express.json());

app.get("/users/:id", (req, res) => {
  const user = users.find(u => `${u.id}` === req.params.id);
  if (!user) {
    return res.status(404).json({ error: "Not found" });
  }
  return res.json(user);
});

app.post("/users", (req, res) => {
  const user: User = req.body;
  users.push(user);
  return res.status(201).json(user);
});

app.listen(3000, () => {
  console.log("Server on :3000");
});
```

Le même fichier tourne sous Node.js avec le vrai Express (`node --import tsx examples/http/users.ts`) et se compile vers un serveur [Axum](https://github.com/tokio-rs/axum) avec `rust-ts build examples/http/users.ts`. L'application se déclare au niveau du fichier ou dans `main`, avec `app.use(...)`, puis les routes, puis `app.listen(port)` en dernière instruction. Chaque route devient une fonction `async fn` Axum. Les paramètres `:id` arrivent par `req.params.id` (une `string`).

- Routes : `app.get`, `app.post`, `app.put`, `app.patch` et `app.delete`, avec des chemins fixes et des paramètres `:nom`. Une route masquée par une route précédente est refusée à la compilation, comme toute paire de routes qu'Axum et Express départageraient différemment.
- Réponses : `res.status(code)`, `res.send(texte)` (`text/html`) et `res.json(valeur)`. Un littéral objet devient `serde_json::json!` dans l'ordre des clés, une interface locale dérive `Serialize`, et les nombres s'écrivent comme `JSON.stringify` (`2`, `1e+21`). `return res.json(...)` est accepté.
- Taille maximale du corps : `express.json({ limit: "10mb" })` et `express.urlencoded({ extended: true, limit: "1mb" })`, en `kb`, `mb`, `gb` ou en octets (`2 * 1024 * 1024`). Sans `limit`, c'est 100 ko. Au-delà, la réponse est la page 413 d'Express. La taille d'un fichier envoyé par un formulaire se règle dans multer : `limits: { fileSize: 5 * 1024 * 1024 }`. Voir [bodyLimits.ts](examples/http/bodyLimits.ts).
- Middleware : `express.json()` (règles de body-parser : `application/json`, 100 ko, mode strict), `cors()` avec ses options par défaut, et `morgan("dev")` ou `morgan("tiny")`. Il se déclare avant les routes et s'exécute dans l'ordre d'Express.
- `const user: User = req.body;` décode le corps JSON avec Serde. Un corps mal formé renvoie la même page 400 qu'Express.
- Une variable de niveau supérieur utilisée par les handlers devient un `static LazyLock<...>`. Si aucun handler ne la modifie (un pool pg, un réglage), elle n'a pas de verrou. Une constante de ce type peut aussi servir dans `main` avant `app.listen`. Sinon, elle est derrière un `Mutex`, et chaque handler sans `await` la verrouille pendant toute son exécution, comme le fil unique de Node.js. Une variable modifiée ne peut servir qu'aux handlers, en dehors de sa déclaration.
- Handlers `async` : `app.get("/books", async (req, res) => { ... })` peut attendre des requêtes pg, `fetch` ou des fonctions `async`. Pendant un `await`, Node.js traite d'autres requêtes. Le handler relâche donc les variables partagées avant chaque `await` et les reprend après (`tokio::sync::Mutex`). Entre deux `await`, il verrouille d'un coup, dans l'ordre de déclaration, toutes les variables qu'il utilise, ce qui évite les interblocages. Un `await` dans une instruction qui utilise une variable partagée (`users.push(await load())`) est refusé, comme une boucle ou une condition qui en lit une avant un `await` dans son corps : place d'abord la valeur dans une `const`. Une erreur dans un handler `async` (une requête SQL qui échoue) arrête le serveur avec le code 1, comme un rejet non géré avec Express 4. Seuls les handlers de route peuvent être `async`.
- Une route inconnue renvoie la page 404 d'Express (`Cannot GET /chemin`), avec les mêmes en-têtes. Une méthode non déclarée renvoie aussi ce 404, et `OPTIONS` liste les méthodes du chemin.

`tests/express.test.ts` lance chaque exemple sous Node.js (avec `NODE_ENV=production`) et en natif, puis compare statuts, en-têtes et corps, ainsi que les lignes de morgan.

Il reste quelques différences. Le routage d'Axum distingue la casse et la barre finale : `/HELLO` et `/hello/` renvoient 404, alors qu'Express les accepte par défaut. Un `req.body` qui ne correspond pas au type déclaré renvoie 400, alors que Node.js garde l'objet tel quel. Les pages d'erreur sont celles du mode production, sans pile d'appels. Une réponse 204 n'a pas d'en-tête `content-length`, `ETag` n'est pas calculé, et le serveur écoute en IPv4 (`0.0.0.0`). Les middleware et `next()` sont décrits [plus bas](#middleware-express). `req.query`, `req.headers` et les autres méthodes de `res` restent hors périmètre, avec un diagnostic à la compilation. Voir [server.ts](examples/http/server.ts), [users.ts](examples/http/users.ts) et [api.ts](examples/db/api.ts) (API JSON sur PostgreSQL).

### Routers et contrôleurs Express

```ts
import express, { type Request, type Response } from "express";

class ProductsController {
  async list(req: Request, res: Response): Promise<void> {
    res.json(products);
  }
}

const productsController = new ProductsController();

const router = express.Router();
router.get("/products", productsController.list);

const app = express();
app.use("/api", router);
app.listen(3000);
```

- `express.Router()` (ou `Router()` importé par son nom) déclare des routes avec `router.get`, `router.post`, etc. `app.use("/api", router)` ou `app.use(router)` les ajoute à l'application, à la place de cet `app.use`, dans l'ordre où Express les essaie. Le chemin de montage s'ajoute devant chaque route : `/api` + `/` donne `/api`. Un router se monte une seule fois, et un même chemin ne peut pas être déclaré dans deux routers différents, car chaque router répond à `OPTIONS` avec ses propres méthodes.
- Un handler peut être une flèche écrite sur place, une fonction du fichier (`router.get("/", health)`) ou une méthode de contrôleur : une méthode d'instance (`productsController.list`, avec `const productsController = new ProductsController();`) ou une méthode statique (`ProductsController.count`). Les méthodes peuvent être `async`. Express appelle la méthode sans son objet, donc `this` y est refusé, et un contrôleur ne contient que des méthodes. Chaque handler devient une `async fn` nommée d'après la fonction (`health`, `products_controller_list`). Une fonction donnée à deux routes est copiée pour chacune. La fonction, la méthode, l'instance et la classe disparaissent du code Rust quand plus rien ne les utilise, et leurs commentaires passent sur le handler.
- Les paramètres peuvent être typés avec `Request` et `Response` importés d'express (ou `express.Request`). Ces types ne servent qu'aux paramètres des handlers.

Voir [router.ts](examples/http/router.ts), comparé à Node.js par `tests/router.test.ts`. Les paramètres dans le chemin de montage ne sont pas encore pris en charge. Les middleware de route et `router.use` sont décrits dans [Middleware Express](#middleware-express).

### Express en plusieurs fichiers

Les routers et les contrôleurs peuvent être dans d'autres fichiers, comme dans un backend Node.js :

**routes.ts**

```ts
import express from "express";
import products, { ProductsController } from "./controllers/products";

const router = express.Router();
router.get("/products", products.list);
router.get("/products/count", ProductsController.count);

export default router;
```

**controllers/products.ts**

```ts
import type { Request, Response } from "express";

const products: Product[] = [];

export class ProductsController {
  async list(req: Request, res: Response): Promise<void> {
    res.json(products);
  }

  static count(req: Request, res: Response): void {
    res.json({ count: products.length });
  }
}

export default new ProductsController();
```

Le fichier d'entrée écrit `import routes from "./routes";` puis `app.use("/api", routes);`.

- Un module exporte un router (`export default router;` ou `export const router = express.Router();`), un contrôleur (`export default new ProductsController();` ou `export const products = new ProductsController();`), une classe pour ses méthodes statiques, ou des fonctions handlers (`export function health(req, res) { ... }`). Le fichier qui les utilise les importe par défaut ou par leur nom.
- Chaque handler reste dans le module Rust de son fichier : `mod products { pub(crate) async fn list() ... }`, appelé par le routeur de `main` sous la forme `products::list`. Les commentaires restent avec lui.
- Une variable de niveau supérieur d'un module, utilisée par ses handlers, devient un `static` de ce module, avec les mêmes règles que dans le fichier d'entrée (verrou seulement si un handler la modifie). Seuls ses handlers peuvent l'utiliser, sauf une constante, que ses fonctions et ses méthodes peuvent aussi lire (voir [Constantes de module](#constantes-de-module)).
- Un router, un contrôleur ou un handler importé ne sert qu'à l'application. Les erreurs pointent dans le fichier qui les contient.
- Une interface sérialisée par `res.json` ou décodée depuis `req.body` doit être déclarée dans le module du handler, comme pour `JSON.parse`. Exception : `res.json` accepte aussi une interface importée d'un modèle (voir [Constantes de module](#constantes-de-module)).

Voir [shop/server.ts](examples/http/shop/server.ts), comparé à Node.js par `tests/expressModules.test.ts`.

### Middleware Express

```ts
import express, { type NextFunction, type Request, type Response } from "express";

interface AuthUser {
  id: int;
  name: string;
  role: string;
}

// Les champs que les middleware ajoutent à la requête.
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

function authenticate(req: Request, res: Response, next: NextFunction): void {
  req.user = { id: 1, name: "Ada", role: "editor" };
  next();
}

function requireRole(role: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.user!.role !== role) {
      return res.status(403).json({ message: "Forbidden" });
    }
    next();
  };
}

const app = express();
app.get("/editor", authenticate, requireRole("editor"), (req, res) => {
  res.send(`Welcome, ${req.user!.name}`);
});
app.listen(3000);
```

Rust généré (extrait) :

```rust
struct ExpressRequest {
    user: Option<AuthUser>,
}

fn authenticate(req: &mut ExpressRequest) -> bool {
    req.user = Some(AuthUser { id: 1, name: String::from("Ada"), role: String::from("editor") });
    true
}

fn require_role(role: &str, req: &ExpressRequest, res: &mut crate::ExpressResponse) -> bool {
    if req.user.as_ref().expect("TypeError: ...").role != role {
        res.status(403).json(&serde_json::json!({ "message": "Forbidden" }));
        return false;
    }
    true
}

async fn get_editor() -> ExpressResponse {
    let mut res = ExpressResponse::new();
    let mut req: ExpressRequest = ExpressRequest { user: None };
    if !authenticate(&mut req) {
        return res;
    }
    if !require_role("editor", &req, &mut res) {
        return res;
    }
    // ...
}
```

- Les middleware se placent entre le chemin et le handler d'une route, dans l'application ou dans un router : `router.get("/x", authenticate, requireRole("admin"), ctrl.list)`. Un middleware est une fonction du fichier `(req, res, next)`, une flèche écrite sur place, ou l'appel d'une fabrique avec des arguments littéraux (`requireRole("admin")`, une fonction qui fait `return (req, res, next) => { ... };`). Il peut être `async`.
- Chaque middleware devient une fonction qui renvoie `true` là où il appelle `next()` et `false` là où il s'arrête. Le handler les appelle dans l'ordre et renvoie la réponse dès que l'un d'eux s'arrête. Une fabrique devient une seule fonction, ses paramètres en premier. Une flèche écrite sur place devient une fonction nommée d'après le handler (`get_guest_middleware`). `req` et `res` ne sont passés qu'aux middleware qui les utilisent, en `&` ou `&mut` selon qu'ils les modifient.
- `next()` s'écrit à la fin du middleware, ou `return next();` n'importe où. `return;`, `return res.status(403).json(...)` ou la fin du middleware arrêtent la requête. Pour transmettre une erreur, utilisez `return next(error);` ou terminez le bloc par `next(error);`.
- Les champs de la requête se déclarent avec l'augmentation standard d'Express (`declare global { namespace Express { interface Request { ... } } }`), tous optionnels, une seule fois dans le programme : dans le fichier de l'application ou dans un module importé (voir [Middleware dans des modules](#middleware-dans-des-modules)). Elle devient la struct `ExpressRequest`, créée vide pour chaque requête. Les middleware et les handlers lisent et modifient ces champs (`req.user = ...`, `req.user!.id`). `x!.champ` devient `x.as_ref().expect(...)`, qui s'arrête comme le `TypeError` de Node.js quand la valeur manque (Node.js répond alors 500, le serveur natif ferme la connexion).
- Un middleware lit les en-têtes et le chemin de la requête. Il n'utilise pas encore les variables partagées, `req.params` ni `req.body`.

Voir [middleware.ts](examples/http/middleware.ts), comparé à Node.js par `tests/middleware.test.ts`.

#### Erreurs Express

```ts
app.get("/missing", (req, res, next) => next(new Error("introuvable")));
app.use((err, req, res, next) => {
  res.status(404).json({ error: err.message, path: req.path });
});
```

Déclarez les quatre paramètres, même si `next` ne sert pas. Le compilateur recherche les gestionnaires enregistrés après la route ou le middleware qui appelle `next(error)`. Le gestionnaire peut lire `err.name` et `err.message`, répondre ou transmettre l’erreur au suivant avec `return next(err);`. Sans gestionnaire restant, le serveur renvoie la page 500 de production.

Une erreur qu’aucun `try` n’attrape dans une route ou un middleware (`throw`, `new URL("x")`, `JSON.parse`, une requête SQL…) va au gestionnaire suivant, comme celle que tu donnes à `next(error)` : tu n’as besoin ni de `try` ni de `next(err)`. Cela vaut aussi pour les fonctions et les méthodes appelées, les fonctions de `map` ou `filter`, et les routes d’un fichier importé. Sans gestionnaire, le client reçoit la page 500 et le serveur continue. Une promesse rejetée dans une route `async` suit le même chemin, comme dans Express 5 ; Express 4 arrête le processus. Voir [errorHandler.ts](examples/http/errorHandler.ts).

```ts
app.get("/orders/:id", async (req, res) => {
  res.json(await findOrder(req.params.id)); // throw fail(404, "no order")
});
app.use((err: HttpError, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  res.status(err.status ?? 500).json({ error: err.message });
});
```

Quelques erreurs donnent encore la page 500 sans passer par le gestionnaire : un indice hors du tableau, un `x!` sans valeur, et l’erreur d’une fonction gardée dans un champ, un tableau ou une `Map`. Un corps JSON invalide reçoit toujours une réponse 400. Le gestionnaire est recopié dans chaque route : pour un middleware, il ne peut pas lire les variables partagées, et pour un fichier importé, il n’utilise que `err`, `req`, `res`, `next` et les objets globaux comme `console`. Une erreur dans un `setTimeout` ou un écouteur WebSocket arrête toujours le serveur, comme Node.js. Voir [uncaught.ts](examples/http/uncaught.ts).

Les gestionnaires synchrones se déclarent dans le fichier de l’application avec une fonction nommée, une flèche écrite sur place ou une flèche stockée dans une constante. Dans un bloc `catch`, transmettez l’erreur avec `return next(err);` ou `throw err;`. Les gestionnaires d’erreur montés sur un chemin et la reprise par `next()` sans argument restent à implémenter.

#### Middleware d'application et de router

```ts
app.use(express.json());
app.use(tagVisit);                       // toutes les requêtes
app.use("/api", authenticate, api);      // les requêtes sous /api, puis le router
app.use("/admin", authenticate, requireRole("admin"));

const api = express.Router();
api.use(requireRole("editor"));          // les requêtes qui entrent dans le router
```

- `app.use(middleware)`, `app.use("/api", middleware...)`, `app.use("/api", middleware..., router)` et `router.use(middleware)` deviennent chacun une couche Axum (`.layer(from_fn(authenticate_layer))`), dans l'ordre d'Express, `express.json()`, `cors()` et `morgan()` compris. Comme dans Express, la couche s'applique à toutes les requêtes sous son chemin (`/api`, `/api/...`, sans distinguer la casse), y compris les chemins inconnus et les méthodes sans route (404), et `OPTIONS`. Un `router.use` s'applique sous le chemin de montage du router.
- La couche remplit l'`ExpressRequest` de la requête et la passe au handler par les extensions de la requête Axum : le handler la reçoit avec `ExpressLocals(req): ExpressLocals<ExpressRequest>`. `ExpressRequest` dérive alors `Clone` et `Default`. Les middleware de route s'exécutent après les couches.
- Un middleware d'application se déclare avant les routes qu'il couvre (Express ne l'applique qu'aux routes déclarées après lui), et un `router.use` avant les routes de son router. `router.use("/chemin", ...)` n'est pas encore pris en charge.

Voir [layers.ts](examples/http/layers.ts), comparé à Node.js par `tests/layers.test.ts`.

#### Middleware dans des modules

```ts
// types.ts
export interface AuthUser { id: int; name: string; role: string; }
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

// middleware/auth.ts
import type { NextFunction, Request, Response } from "express";
import "../types";
export function authenticate(req: Request, res: Response, next: NextFunction): void { ... }
export function requireRole(role: string) { ... }

// routes.ts
import { requireRole } from "./middleware/auth";
router.use(requireRole("editor"));
router.get("/admin", requireRole("admin"), ProfileController.role);

// server.ts
import { authenticate } from "./middleware/auth";
app.use("/api", authenticate, routes);
```

Rust généré (extrait) :

```rust
use crate::auth::authenticate;
use crate::types::ExpressRequest;

mod types {
    pub struct ExpressRequest {
        pub user: Option<AuthUser>,
    }
}

mod auth {
    use crate::types::ExpressRequest;

    pub fn authenticate(req: &mut ExpressRequest) -> bool { ... }
    pub fn require_role(role: &str, req: &ExpressRequest, res: &mut crate::ExpressResponse) -> bool { ... }
}

mod profile {
    use crate::auth::require_role;
    // ...
}
```

- Les middleware s'importent comme les handlers (`import { authenticate } from "./middleware/auth"`) et restent dans le module Rust de leur fichier. Ils servent dans les routes, `app.use` et `router.use`, y compris dans un router ou un contrôleur d'un autre fichier. Le handler qui les appelle importe ce qu'il lui faut (`use crate::auth::require_role;`), même quand c'est le fichier du router qui avait écrit l'import.
- L'augmentation de `Request` se déclare une seule fois, dans n'importe quel fichier atteint par les imports : un fichier de types importé pour son effet (`import "./types";`), ou le fichier des middleware. `ExpressRequest` reste dans le module Rust de ce fichier, et les autres modules l'importent (`use crate::types::ExpressRequest;`) seulement quand leur code la nomme. Le compilateur signale une deuxième augmentation, et un module qui utilise la requête alors que l'augmentation est dans le fichier de l'application.
- Un middleware exporté qu'aucune route n'utilise ne produit pas de Rust, puisque seul Express l'appelle.

Voir [office](examples/http/office/server.ts), comparé à Node.js par `tests/middlewareModules.test.ts`.

#### Contexte de requête avec AsyncLocalStorage

Déclare le stockage au niveau du module. Termine le middleware par `run(valeur, next)` pour que les fonctions appelées en aval retrouvent le contexte de cette requête, y compris après un `await`.

```ts
import express from "express";
import { AsyncLocalStorage } from "node:async_hooks";

interface Trace {
  id: string;
}

const trace = new AsyncLocalStorage<Trace>();
const app = express();
app.use("/api", (req, res, next) => {
  const id = req.get("X-Request-Id") ?? "anonymous";
  trace.run({ id }, next);
});

function requestId(): string {
  const current = trace.getStore();
  return current?.id ?? "outside";
}

app.get("/api/id", (req, res) => {
  res.send(requestId());
});
app.listen(3000);
```

L’identifiant de cet exemple sert au suivi des requêtes. Pour filtrer des données par organisation, utilise une identité vérifiée par le middleware d’authentification et refuse la requête si le contexte requis manque.

Le stockage est local à la tâche Tokio. `getStore()` renvoie `undefined` hors contexte. Les appels imbriqués de `run` rétablissent la valeur précédente. Pour une fonction fléchée asynchrone, écris `await trace.run(valeur, async () => { ... })`. Les callbacks de `setTimeout` et `setInterval` conservent le contexte actif à leur programmation.

En Rust, `getStore()` renvoie une copie. Traite le contexte comme une valeur en lecture seule. Les mutations partagées, `enterWith`, `exit` et `disable` restent hors périmètre. Voir [context.ts](examples/http/context.ts) et [trace.ts](examples/http/context/trace.ts) pour le partage entre modules.

#### Lire la requête

```ts
function authenticate(req: Request, res: Response, next: NextFunction): void {
  if (req.path === "/health") {
    return next();
  }
  const header = req.headers.authorization;
  if (header === undefined || !header.startsWith("Bearer ")) {
    res.status(401).json({ message: "Missing token" });
    return;
  }
  req.client = { token: header.slice(7) };
  next();
}

api.get("/products", (req, res) => {
  const search = (req.query.search as string | undefined) ?? "";
  const format = req.query.format === "csv" ? "csv" : "json";
  const agent = req.get("User-Agent") ?? "unknown";
  // ...
});
```

Rust généré (extrait) :

```rust
fn authenticate(incoming: &ExpressIncoming, req: &mut ExpressRequest, res: &mut crate::ExpressResponse) -> bool {
    if incoming.path() == "/health" {
        return true;
    }
    let header = incoming.header("authorization");
    let Some(header) = header.filter(|header| header.starts_with("Bearer ")) else {
        res.status(401).json(&serde_json::json!({ "message": "Missing token" }));
        return false;
    };
    // ...
}

async fn get_api_products(ExpressLocals(req): ExpressLocals<ExpressRequest>, incoming: ExpressIncoming) -> ExpressResponse {
    let incoming = incoming.under("/api");
    let search = match incoming.query("search") { Some(value) => value, None => String::from("") };
    let format = if incoming.query("format").as_deref() == Some("csv") { /* ... */ };
```

- `req.query.nom` (ou `req.query["nom"]`) se lit avec un cast, comme l’exige TypeScript : `req.query.page as string | undefined` donne une `Option<String>`, à compléter par `?? "1"`. Sans cast, seule la comparaison à une chaîne est acceptée (`req.query.format === "csv"`). La valeur est décodée comme Express (`+` devient une espace, `%C3%A9` devient `é`, un `%` invalide laisse le texte tel quel). Quand une clé est répétée (`?a=1&a=2`), Node.js donne un tableau que le cast cache ; le serveur natif prend la première valeur. Les clés à crochets (`a[b]=1`) ne sont pas décodées en objets.
- `req.headers.authorization`, `req.headers["x-tenant"]`, `req.get("User-Agent")` et `req.header(...)` donnent une `Option<String>`, sans distinction de casse. Les valeurs répétées sont jointes comme Node.js (`, `, `; ` pour `cookie`, la première pour les en-têtes qui ne se répètent pas comme `authorization`), et `req.get` confond `referer` et `referrer`.
- `req.path`, `req.url`, `req.originalUrl` et `req.method` sont des chaînes. Comme dans Express, `req.path` et `req.url` sont relatifs au chemin de montage du router ou du middleware (`/api`), et `req.originalUrl` reste l’URL reçue.
- Le handler reçoit ces données avec l’extracteur `ExpressIncoming`, les couches de `app.use` le construisent, et les middleware qui les lisent l’empruntent (`&ExpressIncoming`). Les autres propriétés (`req.ip`, `req.cookies`, `req.baseUrl`) ne sont pas encore prises en charge.
- `const { id, author: name } = req.params;` lit les paramètres du chemin. `const { q, page = "1" } = req.query as BookQuery;` lit la query string. L'interface du cast n'a que des champs `string` facultatifs, et chaque valeur devient `incoming.query("q")`, complétée par sa valeur par défaut. Sans cast, la déstructuration de `req.query` est refusée. Voir [search.ts](examples/http/search.ts), comparé à Node.js par `tests/destructuringPatterns.test.ts`.

Voir [request.ts](examples/http/request.ts), comparé à Node.js par `tests/request.test.ts`.

#### En-têtes et corps bruts

```ts
app.get("/report.csv", (req, res) => {
  const name = "report 2026.csv";
  res.set("Content-Type", "text/csv");
  res.set("Content-Disposition", `attachment; filename="${encodeURIComponent(name)}"`);
  res.send("id,total\n1,42\n");
});

app.get("/document.pdf", (req, res) => {
  const pdf = Buffer.from("%PDF-1.4 fake");
  res.set({ "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="document.pdf"' });
  res.end(pdf);
});
```

Rust généré (extrait) :

```rust
async fn get_report_csv() -> ExpressResponse {
    let mut res = ExpressResponse::new();
    let name = String::from("report 2026.csv");
    res.set("Content-Type", "text/csv");
    res.set("Content-Disposition", &format!("attachment; filename=\"{}\"", crate::rust_ts_encode_uri_component(name.as_str())));
    res.send("id,total\n1,42\n");
    res
}

async fn get_document_pdf() -> ExpressResponse {
    let mut res = ExpressResponse::new();
    let pdf = String::from("%PDF-1.4 fake").as_bytes().to_vec();
    res.set("Content-Type", "application/pdf").set("Content-Disposition", "inline; filename=\"document.pdf\"");
    res.end(&pdf);
    res
}
```

- `res.set(nom, valeur)` et `res.header(...)` suivent Express : un type `text/*`, `application/javascript` ou `application/json` sans charset reçoit `; charset=utf-8`. `res.set({ ... })` pose plusieurs en-têtes. `res.setHeader(nom, valeur)` garde la valeur telle quelle. Les appels se chaînent (`res.set(...).status(503).json(...)`).
- `res.send(texte)` et `res.json(valeur)` gardent le type déjà posé et y mettent `charset=utf-8`, comme Express (`application/vnd.api+json; charset=utf-8`). `res.send(buffer)` envoie des octets, en `application/octet-stream` par défaut.
- `res.end()`, `res.end(buffer)` et `res.end(texte)` envoient le corps sans toucher aux en-têtes. Une réponse 204 ou 304 n’a pas de corps.
- Une valeur d’en-tête qui contient un caractère hors Latin-1 ou de contrôle donne une erreur 500, comme Node.js (`ERR_INVALID_CHAR`). Un en-tête posé après le corps est ignoré et signalé sur la sortie d’erreur (`ERR_HTTP_HEADERS_SENT`), et la première réponse part.
- `encodeURIComponent(texte)` et `encodeURI(texte)` encodent comme JavaScript. `decodeURIComponent(texte)` et `decodeURI(texte)` décodent ; un texte incorrect donne `URIError: URI malformed`, qu'un `try` attrape.
- Différences connues : à une requête `HEAD` sur une route qui répond par `res.end(...)`, ou qui reçoit un 304, Node.js n’envoie pas de `Content-Length`, le serveur natif l’envoie. Express ajoute aux réponses de `res.json` et `res.send` un `ETag` calculé sur le corps (et répond 304 quand il n’a pas changé) : le serveur natif ne le fait pas encore.
- `res.sendStatus(404)` répond avec le statut et son nom en texte (`Not Found`), ou le nombre pour un statut sans nom. Une réponse 204, 205 ou 304 n'a pas de corps. Voir [statuses.ts](examples/http/statuses.ts).
- `res.render`, `res.format` et `res.jsonp` ne sont pas encore pris en charge.

Voir [headers.ts](examples/http/headers.ts), comparé à Node.js par `tests/headers.test.ts`.

#### Fichiers statiques et route attrape-tout

```ts
import { resolve } from "node:path";

app.use("/api", api);
app.use(express.static("client/dist"));

app.get("/download", (req, res) => {
  res.set("Content-Disposition", 'attachment; filename="letters.txt"');
  res.sendFile("letters.txt", { root: "exports" });
});

// Application monopage : toute autre requête GET reçoit index.html.
app.get("*", (req, res) => {
  res.sendFile(resolve("client/dist/index.html"));
});
```

Rust généré (extrait) :

```rust
async fn get_all(incoming: ExpressIncoming) -> ExpressResponse {
    let mut res = ExpressResponse::new();
    res.send_file(&incoming, resolve(&["client/dist/index.html"]).as_str(), None).await;
    res
}

fn main() {
    let app = Router::new()
        .route("/api/products", express_route(get(get_api_products), "GET,HEAD"))
        .route("/download", express_route(get(get_download), "GET,HEAD"))
        .route("/{*path}", express_route(get(get_all), "GET,HEAD").layer(from_fn(express_decode_path)))
        .route("/", express_route(get(get_all), "GET,HEAD"))
        .fallback(express_not_found)
        .layer(from_fn_with_state(ExpressStatic::new("client/dist", "/", &["/api/products"]), express_static));
```

- `express.static(dossier)` et `app.use("/assets", express.static(dossier))` servent les fichiers comme `serve-static` et `send` : `Content-Type` selon l’extension (la table de mime 1.6, avec `charset=UTF-8` pour le texte), `Accept-Ranges`, `Cache-Control: public, max-age=0`, `Last-Modified` et un `ETag` faible (taille et date de modification). Les requêtes conditionnelles répondent 304 ou 412, une plage d’octets unique 206 et une plage impossible 416 ; plusieurs plages donnent le fichier entier. Un chemin qui finit par `/` sert son `index.html`, un dossier sans `/` redirige (301) vers la même URL avec `/`.
- Les chemins restent sous le dossier (`..` donne 403), un nom qui commence par un point en fin de chemin n’est pas servi (`.env`), et une requête que les fichiers ne servent pas continue vers les middleware et les routes déclarés après. Comme dans Express, les routes GET déclarées avant `express.static` passent en premier. Le dossier est relatif au répertoire courant, ou absolu (`resolve(...)`).
- `res.sendFile(chemin)` prend un chemin absolu, ou un nom et `{ root: dossier }`. Un fichier absent donne la page 404 d’Express et l’erreur sur la sortie d’erreur, comme Node.js.
- `app.get("*", handler)` (ou `"/*"`) répond aux requêtes GET qu’aucune route déclarée avant ne prend, y compris celles d’un chemin qui n’a que d’autres méthodes (`app.post("/orders")`). Une route GET déclarée après est refusée, puisqu’Express ne l’atteindrait jamais. Un chemin mal encodé (`/%zz`) donne 400, comme Express.
- Tokio lit le fichier par blocs de 64 Kio, dans les limites de la plage demandée. Les deux API acceptent des options littérales comme `{ maxAge: "1d", etag: false, dotfiles: "deny" }`. La durée se donne en millisecondes ou avec une unité courte (`ms`, `s`, `m`, `h`, `d`, `w`, `y`). La règle `dotfiles` accepte `"ignore"`, `"deny"` et `"allow"` et s’applique aussi aux dossiers cachés.
- Avec `express.static`, `fallthrough: false` renvoie directement les erreurs au client et répond 405 aux méthodes autres que GET et HEAD. Le callback de `sendFile` est décrit dans [Fichiers à télécharger](#fichiers-à-télécharger). Les chemins `/data.json/` et `/DATA.JSON` atteignent la route `/data.json` dans Express, mais la route attrape-tout dans le serveur natif.

Voir [files.ts](examples/http/files.ts) et son dossier [public](examples/http/public), comparés à Node.js par `tests/files.test.ts`.

#### Redirections

```ts
// Sans session, la page de connexion (302).
function signedIn(req: Request, res: Response, next: NextFunction): void {
  if (!req.get("X-Session")) {
    res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
    return;
  }
  next();
}

app.get("/commandes/:id", (req, res) => {
  res.redirect(301, `/orders/${req.params.id}`);
});
```

Rust généré (extrait) :

```rust
res.redirect(&incoming, 301, format!("/orders/{id}").as_str());
```

- `res.redirect(adresse)` répond 302, `res.redirect(statut, adresse)` avec ton statut. Les deux marchent dans une route, un middleware et une route `async`.
- `res.location(adresse)` pose seulement l'en-tête `Location` ; la réponse reste à envoyer.
- L'adresse est encodée comme par Express (`/a b` devient `/a%20b`, ce qui est déjà encodé est gardé). L'adresse `"back"` renvoie à la page d'où vient le navigateur, ou à `/`. Le petit corps de la réponse est un texte ou une page HTML selon l'en-tête `Accept`, et `Vary: Accept` est ajouté.
- Ne redirige pas vers une adresse qui vient telle quelle de la requête (`req.query.next`) : vérifie d'abord qu'elle appartient à ton site. Comme Express, le serveur ne le fait pas pour toi.

Voir [redirects.ts](examples/http/redirects.ts), comparé à Node.js par `tests/redirects.test.ts`.

#### Cookies

```ts
app.post("/login", (req, res) => {
  res.cookie("session", token, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 3600000 });
  res.json({ ok: true });
});

app.post("/logout", (req, res) => {
  res.clearCookie("session");
  res.status(204).end();
});
```

Rust généré (extrait) :

```rust
res.cookie("session", token.as_str(), ExpressCookie { http_only: true, secure: true, same_site: Some("lax"), max_age: Some(3600000.0), ..Default::default() });
res.clear_cookie("session", ExpressCookie::default());
```

- `res.cookie(nom, valeur, options?)` ajoute un `Set-Cookie`, encodé comme par Express. La valeur est un texte, un nombre, un booléen, ou un objet (`j:` suivi de son JSON, le format que lit cookie-parser). Plusieurs cookies s'ajoutent, aussi entre un middleware et la route.
- Les options s'écrivent dans l'appel : `maxAge` (millisecondes), `expires` (une `Date`), `path` (`/` par défaut), `domain`, `httpOnly`, `secure`, `sameSite`, `priority` et `partitioned`.
- `res.clearCookie(nom, options?)` efface le cookie. Donne le même `path` et le même `domain` qu'à sa création.
- `res.append(nom, valeur)` ajoute une valeur à un en-tête (`Link`, `Vary`, `Set-Cookie`) sans remplacer les précédentes. Les valeurs sont réunies sur une ligne avec une virgule, sauf les cookies.
- Un nom ou une option incorrects dans le programme sont refusés à la compilation. Un nom, un domaine ou un chemin incorrects à l'exécution donnent une erreur 500, comme Express.
- Pour lire les cookies de la requête et pour les cookies signés (`signed: true`), utilise `cookie-parser` (ci-dessous). L'option `encode` n'est pas prise en charge.

Voir [cookies.ts](examples/http/cookies.ts), comparé à Node.js par `tests/cookies.test.ts`.

Le paquet `cookie-parser` lit les cookies de la requête :

```ts
import cookieParser from "cookie-parser";

app.use(cookieParser(process.env.COOKIE_SECRET ?? "dev"));

app.get("/", (req, res) => {
  const theme = req.cookies.theme ?? "light";
  const cart = req.cookies.cart as Cart | undefined; // écrit par res.cookie("cart", { ... })
  const user = req.signedCookies.user ?? "";
  res.json({ theme, items: cart?.items.length ?? 0, user });
});
```

Rust généré (extrait) :

```rust
let theme = match incoming.cookie("theme") { Some(value) => value, None => String::from("light") };
let cart = incoming.cookie_json::<Cart>("cart");
```

- `req.cookies.nom` et `req.cookies["nom"]` donnent un texte ou `undefined`, dans une route et dans un middleware. Un cast vers une interface lit l'objet d'un cookie.
- `cookieParser("secret")` permet `res.cookie("user", id, { signed: true })` et `req.signedCookies.user`. Avec une liste `[nouveau, ancien]`, le premier secret signe et tous sont essayés à la lecture, ce qui permet d'en changer. Un cookie signé est lisible par le navigateur : il ne peut pas le modifier, mais n'y mets rien de confidentiel.
- Différences voulues : un cookie signé modifié donne `undefined` (`false` avec Express), et un objet qui ne correspond pas à l'interface aussi, là où la route plante souvent sous Node.js. Un cookie d'objet lu sans cast donne `undefined`.
- Ne sont pas pris en charge : les options de `cookieParser`, et la lecture de tous les cookies à la fois (`Object.keys(req.cookies)`).

Voir [sessions.ts](examples/http/sessions.ts), comparé à Node.js par `tests/cookieParser.test.ts`.

#### Fichiers à télécharger

```ts
// Un fichier fabriqué par le programme.
app.get("/sales.csv", (req, res) => {
  res.attachment("sales.csv").send(text);
});

// Un fichier du disque, enregistré sous un autre nom.
app.get("/letters", (req, res) => {
  res.download("exports/letters.txt", "my letters.txt");
});
```

Rust généré (extrait) :

```rust
res.set("Content-Type", "text/csv").set("Content-Disposition", "attachment; filename=\"sales.csv\"").send(text.as_str());
res.send_download(&incoming, "exports/letters.txt", Some("my letters.txt")).await;
```

- `res.type("xlsx")` pose le `Content-Type` d'une extension (table de mime 1.6) ; un type complet comme `"text/csv"` est gardé. `res.contentType` est le même appel.
- `res.attachment(nom)` pose le type selon l'extension et le nom du fichier que le navigateur enregistre ; `res.attachment()` demande seulement l'enregistrement. Ajoute `.send(buffer)` pour un fichier Excel, PDF ou Word. Les accents, les guillemets et les émojis du nom sont écrits comme par Express. Un nom écrit dans le programme est calculé à la compilation.
- `res.download(chemin, nom?, options?)` envoie un fichier du disque comme `res.sendFile` (plages, 304, `HEAD`). Le chemin est relatif au répertoire courant ou à `root`. Les options sont `root`, `maxAge`, `etag`, `dotfiles` et `headers`. Un fichier absent donne la page 404, sans les en-têtes du téléchargement. Si le chemin vient de la requête, donne toujours `root` : le serveur refuse alors d'en sortir.
- `res.download` dans un middleware n'est pas pris en charge.
- Différence voulue : pour un nom accentué (`été.csv`) avec `res.send`, Node.js encode l'en-tête deux fois et le nom arrive abîmé. Le serveur natif envoie le bon nom.

Voir [downloads.ts](examples/http/downloads.ts), comparé à Node.js par `tests/downloads.test.ts`.

`res.download` et `res.sendFile` acceptent un callback en dernier argument. Il sert à supprimer un fichier temporaire une fois envoyé, ou à répondre toi-même quand le fichier manque :

```ts
res.download(path, "report.csv", err => {
  unlinkSync(path);
  console.log(err ? `report: ${err.message}` : "report: sent and removed");
});
```

- Si le fichier peut être envoyé, le callback s'exécute quand le dernier octet est remis à la connexion. Si le client part avant la fin, `err.message` vaut `Request aborted`. Dans les deux cas la réponse est déjà partie : `res.headersSent` vaut `true`.
- Si le fichier manque, est interdit, ou ne répond pas à la demande (412, 416), le callback reçoit l'erreur tout de suite. C'est alors à lui de répondre, avec `res.status(404).json(...)`, `res.redirect(...)` ou `next(err)`. Sans réponse de sa part, le client attend, comme avec Express.
- Pour lire le statut ou le code de l'erreur, déclare une interface : `interface FileError extends Error { status?: int; code?: string }`, puis `(err: FileError) => ...`.
- Le callback peut être `async`. Écris-le sur place, sous forme de fonction fléchée. Il reçoit une copie des variables qu'il lit : une variable que les gestionnaires modifient est refusée.

Voir [temporaryFiles.ts](examples/http/temporaryFiles.ts), comparé à Node.js par `tests/fileCallbacks.test.ts`.

#### Formulaires

```ts
interface Contact {
  name: string;
  email: string;
  newsletter?: string;
}

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.post("/contact", (req, res) => {
  const contact: Contact = req.body;
  res.status(201).json({ name: contact.name, newsletter: contact.newsletter === "on" });
});
```

- `express.urlencoded()` lit les corps `application/x-www-form-urlencoded` comme body-parser : UTF-8, 100 ko au plus (413 au-delà), 1000 paramètres au plus (413), un autre charset donne 415. `+` devient une espace, et les échappements `%XX` sont décodés comme qs (`extended: true`, le défaut) ou querystring (`extended: false`).
- Le corps remplit le même `req.body` que `express.json()` : une même route accepte le formulaire et sa version JSON. Les valeurs d’un formulaire sont des chaînes, donc l’interface n’a que des champs `string` ou `string` facultatifs. Une clé répétée (`tag=a&tag=b`) donne un tableau et une clé à crochets (`name[first]=a`) un objet : un champ `string` les refuse, comme un champ obligatoire absent, avec la page 400 d’Express (Node.js passe ces valeurs au handler malgré le type).
- Les options prises en charge sont `extended` et `limit`.

Voir [forms.ts](examples/http/forms.ts), comparé à Node.js par `tests/forms.test.ts`.

#### En-têtes de sécurité avec helmet

```ts
import helmet from "helmet";

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        "img-src": ["'self'", "data:", "blob:"],
      },
    },
    strictTransportSecurity: { maxAge: 31536000, preload: true },
    xFrameOptions: { action: "deny" },
  }),
);
```

Rust généré (extrait) :

```rust
    let app = Router::new()
        .route("/api/status", express_route(get(get_api_status), "GET,HEAD"))
        .fallback(express_not_found)
        .layer(from_fn_with_state(
            ExpressHelmet::new(&[
                ("content-security-policy", "img-src 'self' data: blob:;default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';frame-ancestors 'self';object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' https: 'unsafe-inline';upgrade-insecure-requests"),
                ("cross-origin-opener-policy", "same-origin"),
                ("cross-origin-resource-policy", "same-origin"),
                ("origin-agent-cluster", "?1"),
                ("referrer-policy", "no-referrer"),
                ("strict-transport-security", "max-age=31536000; includeSubDomains; preload"),
                ("x-content-type-options", "nosniff"),
                ("x-dns-prefetch-control", "off"),
                ("x-download-options", "noopen"),
                ("x-frame-options", "DENY"),
                ("x-permitted-cross-domain-policies", "none"),
                ("x-xss-protection", "0"),
            ]),
            express_helmet,
        ));
```

- `helmet()` pose les en-têtes de helmet 7 (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options`...) et retire `X-Powered-By`, sur toutes les réponses qui passent par la couche : routes, middleware, `express.static` et pages d’erreur.
- Le compilateur lit les options comme `helmet()` les lit. Chaque en-tête se désactive avec `false` (`crossOriginEmbedderPolicy: true` active celui qui est désactivé par défaut) et prend ses options (`policy`, `maxAge`, `action`...). Les anciens noms (`hsts`, `frameguard`, `noSniff`...) restent acceptés. Les directives de CSP s’ajoutent à celles par défaut : `useDefaults: false` part de zéro, `reportOnly: true` donne `Content-Security-Policy-Report-Only`. Une option que helmet refuse est une erreur de compilation, avec le message de helmet. Ses avertissements (une valeur `self` sans apostrophes...) s’affichent au démarrage du serveur, comme sous Node.js.
- Comme dans Express, un en-tête posé par le handler (`res.set("X-Frame-Options", "SAMEORIGIN")`) remplace celui de helmet, et les pages d’erreur gardent leur `Content-Security-Policy: default-src 'none'`.
- Les options sont des littéraux écrits en place, calculs sur les nombres compris (`maxAge: 365 * 24 * 60 * 60`) : les variables (`process.env`) et les fonctions (nonces) ne sont pas encore prises en charge. `...helmet.contentSecurityPolicy.getDefaultDirectives()` est refusé, et inutile puisque helmet ajoute déjà ces directives. Comme `null` n’existe pas en rust-ts, une directive par défaut se retire avec `useDefaults: false` et la liste des directives voulues. Les middleware seuls (`helmet.frameguard()`), helmet dans une route ou sous un chemin (`app.use("/api", helmet())`) et les caractères non ASCII dans les directives ne sont pas encore pris en charge.

Voir [security.ts](examples/http/security.ts), comparé à Node.js par `tests/helmet.test.ts`.

#### Limites de débit avec express-rate-limit

```ts
import rateLimit from "express-rate-limit";

// 100 requêtes par quart d’heure sur l’API, annoncées par les en-têtes RateLimit.
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
});

app.use("/api", apiLimiter);

app.get("/search", rateLimit({ max: 3, message: "Slow down" }), (req, res) => {
  res.send("results");
});
```

Rust généré (extrait) :

```rust
static API_LIMITER: LazyLock<ExpressRateLimit> = LazyLock::new(|| {
    ExpressRateLimit::new()
        .window_ms(900000)
        .max(100)
        .legacy_headers(false)
        .standard_headers("draft-6")
});

async fn api_limiter_layer(request: Request, next: Next) -> Response {
    if !express_under(request.uri().path(), "/api") {
        return next.run(request).await;
    }
    let incoming = ExpressIncoming::new(&request, "/api");
    let mut res = ExpressResponse::new();
    if !API_LIMITER.check(&incoming, &mut res) {
        return res.into_response();
    }
    express_carry(res, next.run(request).await)
}
```

- Un limiteur compte en mémoire les requêtes de chaque adresse IP cliente, comme le `MemoryStore` d’express-rate-limit 6 : une fenêtre de `windowMs` commune à tous les clients, la première commençant au démarrage du serveur. Au-delà de `max`, il répond `statusCode` (429) avec `message` : du HTML pour une chaîne, du JSON pour un objet. `max: 0` ne limite rien. La clé est l’adresse de la connexion (`trust proxy` n’est pas pris en charge).
- Il se donne à `app.use(...)`, à `app.use("/api", limiter, router)`, à `router.use(...)` ou à une route, déclaré (`const apiLimiter = rateLimit({ ... })`) ou écrit en place. Un limiteur utilisé à plusieurs endroits garde un seul compte, comme sous Node.js.
- Les en-têtes sont ceux de la bibliothèque : `X-RateLimit-Limit`, `-Remaining` et `-Reset` (`legacyHeaders`, ou son ancien nom `headers`), `RateLimit-Policy`, `RateLimit-Limit`, `-Remaining` et `-Reset` (`standardHeaders: true` ou `"draft-6"`), `RateLimit` (`"draft-7"`), et `Retry-After` au-delà de la limite. Ses avertissements et erreurs (`X-Forwarded-For` sans `trust proxy`, `max: 0`, `draft_polli_ratelimit_headers`) s’affichent comme sous Node.js, sans la pile JavaScript ; `validate: false` les coupe.
- Les en-têtes qu’un middleware de `app.use` pose avant `next()` (un limiteur, ou `res.set("X-Api-Version", "2")`) restent sur la réponse des handlers qui suivent, sauf s’ils posent les leurs, comme dans Express.
- Les options sont des littéraux, calculs sur les nombres compris (`15 * 60 * 1000`). Ne sont pas encore pris en charge : les fonctions (`keyGenerator`, `skip`, `handler`, `max(req)`), les autres stores (Redis, PostgreSQL...), `skipFailedRequests` et `skipSuccessfulRequests`, les limiteurs déclarés dans un module importé, et un limiteur dans une route dont le handler vient d’un autre module (il se donne alors à `app.use("/api", limiter, router)`).

Voir [limits.ts](examples/http/limits.ts), comparé à Node.js par `tests/rateLimit.test.ts`.

#### Envoi de fichiers avec multer

```ts
import multer from "multer";

// Des fichiers de 1 Mo au plus, gardés en mémoire.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024 } });

// Un fichier : req.file, undefined quand le formulaire n’en a pas.
app.post("/avatar", requireKey, upload.single("avatar"), (req, res) => {
  const file = req.file;
  if (file === undefined) {
    res.status(400).json({ error: "Choose a file" });
    return;
  }
  res.json({ name: file.originalname, type: file.mimetype, size: file.size });
});

// Plusieurs champs : les fichiers de chacun, par son nom.
app.post("/application", upload.fields([{ name: "resume", maxCount: 1 }, { name: "letters", maxCount: 3 }]), (req, res) => {
  const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
  if (files === undefined) {
    res.status(400).send("Send the form as multipart/form-data");
    return;
  }
  const resume = files["resume"] ?? [];
  const letters = files.letters ?? [];
  res.json({ resume: resume.length, letters: letters.length });
});
```

Rust généré (extrait) :

```rust
// Des fichiers de 1 Mo au plus, gardés en mémoire.
static UPLOAD: ExpressMulter = ExpressMulter::new().file_size(1048576);

// Un fichier : req.file, undefined quand le formulaire n’en a pas.
async fn post_avatar(incoming: ExpressIncoming, multipart: ExpressMultipart) -> ExpressResponse {
    let mut res = ExpressResponse::new();
    let mut req_file: Option<ExpressFile> = None;
    if !require_key(&incoming, &mut res) {
        return res;
    }
    if !UPLOAD.single("avatar").run(multipart, &mut req_file, &mut res).await {
        return res;
    }
    let Some(file) = req_file else {
        res.status(400).json(&serde_json::json!({ "error": "Choose a file" }));
        return res;
    };
    res.json(&serde_json::json!({ "name": file.originalname, "type": file.mimetype, "size": file.size }));
    res
}
```

- `multer()` ou `multer({ storage: multer.memoryStorage(), ... })` garde les fichiers en mémoire, comme le `memoryStorage` de multer 2 ; l’instance devient une `static`. Ses middleware `upload.single(name)`, `upload.array(name, maxCount)` et `upload.fields([{ name, maxCount }])` se donnent aux routes de l’application ou d’un routeur, avec d’autres middleware, dans l’ordre d’Express. Le corps `multipart/form-data` est lu au fil de son arrivée, comme busboy le lit ; un corps d’un autre type n’est pas lu.
- `upload.single` remplit `req.file`, un `Express.Multer.File` ou `undefined` (une `Option`), avec `fieldname`, `originalname`, `encoding`, `mimetype`, `size` et `buffer` (le contenu, un `Buffer`). Tu peux le lire en place : `if (!req.file) { ...; return; }`, puis `req.file.buffer`. `upload.array` et `upload.fields` remplissent `req.files`, qui se lit avec un cast gardant `undefined`, sa valeur quand la requête n’est pas en multipart : `req.files as Express.Multer.File[] | undefined`, ou `req.files as { [fieldname: string]: Express.Multer.File[] } | undefined`, dont chaque champ se lit avec `files["resume"] ?? []` ou `files.letters ?? []`. Un fichier passé à `res.json` donne le JSON de Node.js (`"buffer": { "type": "Buffer", "data": [...] }`).
- Les champs texte du formulaire remplissent `req.body`, lu avec une interface comme pour `express.json()` (`const note: Note = req.body`). Les noms à crochets (`address[city]`, `tags[]`, `lines[0]`) donnent des objets et des tableaux, comme append-field. Une valeur qui n’a pas la forme du type répond 400, là où Node.js la passe au handler.
- Les options sont des littéraux, calculs sur les nombres compris (`1024 * 1024`), et le compilateur les lit comme multer : les limites (`fileSize`, `files`, `fields`, `fieldSize`, `fieldNameSize`, `parts`, `fieldNestingDepth`, `fieldArrayIndexLimit`, `Infinity` compris), `preservePath` (sans lui, un nom de fichier est réduit à son dernier segment : `docs/cv.pdf` devient `cv.pdf`) et `defParamCharset`. Celui-ci vaut `latin1` par défaut, comme dans multer : un nom de fichier UTF-8 envoyé sans `filename*` arrive mal décodé, en natif comme sous Node.js. `utf8`, `latin1`, `utf16le` et `base64` sont pris en charge. Une limite que multer refuse est une erreur de compilation, avec le message de multer.
- Au-delà d’une limite, pour un fichier d’un champ que le middleware n’attend pas (`Unexpected file field`) ou pour un corps mal formé, la requête reçoit la page 500 d’Express une fois le corps lu en entier, et l’erreur s’affiche sur la sortie d’erreur (`MulterError: File too large`, `Error: Unexpected end of form`), comme sous Node.js en production. Les erreurs de multer et de busboy sont vérifiées dans le même ordre : la première l’emporte.
- Ne sont pas encore pris en charge : `fileFilter`, `dest` et `diskStorage`, `upload.none()` et `upload.any()`, le rappel d’erreur (`upload.single("avatar")(req, res, (err) => ...)`), multer dans un module importé ou dans une route dont le handler vient d’un autre module, `req.file` lu par un middleware, `req.file?.size`, `Object.entries(files)` et les autres charsets. Un middleware de multer donné à `app.use` est refusé : il se donne aux routes qui reçoivent les fichiers.
- Différences avec Node.js : un indice de tableau au-delà de 100 000 dans un nom de champ (`lines[200000]`) donne l’erreur `Field name array index too large`, là où JavaScript crée un tableau à trous. Dans un nom de fichier décodé en `utf16le`, une moitié isolée de paire de substitution devient U+FFFD, là où les chaînes de JavaScript la gardent.

Voir [uploads.ts](examples/http/uploads.ts), comparé à Node.js par `tests/multer.test.ts`.

### WebSockets avec ws

```ts
import express from "express";
import { WebSocketServer, WebSocket } from "ws";

const app = express();
const server = app.listen(3000, () => {
  console.log("listening on port 3000");
});
const wss = new WebSocketServer({ server, path: "/chat" });

wss.on("connection", (ws) => {
  ws.send(`welcome, ${wss.clients.size} online`);
  ws.on("message", (data, isBinary) => {
    if (isBinary) {
      ws.send(data, { binary: true });
      return;
    }
    wss.clients.forEach((client) => {
      if (client !== ws && client.readyState === WebSocket.OPEN) {
        client.send(data.toString());
      }
    });
  });
  ws.on("close", (code, reason) => {
    console.log(`close ${code} ${reason.toString()}`);
  });
  ws.on("error", (err) => {
    console.log(err.message);
  });
});
```

Le vrai package [ws](https://github.com/websockets/ws), attaché au serveur Express, devient les WebSockets d'Axum sur le même port. La forme attendue : `const server = app.listen(...)`, puis `new WebSocketServer({ server })` (ou `{ server, path: "/chat" }`), puis `wss.on("connection", (ws) => { ... })` en dernière instruction.

- Chaque connexion exécute une fonction `async fn ws_connection(ws: WsClient, mut events: WsEvents)`. D'abord les instructions du handler de connexion, puis une boucle sur les événements de la connexion. Chaque listener `ws.on("message" | "close" | "error", ...)` devient un bras de `match`. Les listeners s'enregistrent au premier niveau du handler, une seule fois par événement. Dans un listener, `return;` passe à l'événement suivant (`continue`).
- Paramètres des listeners : `message` reçoit `(data: Buffer, isBinary: boolean)`, `close` reçoit `(code: number, reason: Buffer)` et `error` reçoit `(err: Error)`. `WebSocket.RawData` s'écrit aussi `Buffer`.
- Envoi : `ws.send(texte)` envoie une trame texte, `ws.send(buffer)` une trame binaire, et `ws.send(data, { binary })` choisit. Après la fermeture, l'envoi est ignoré, comme avec ws. Un `send` ne bloque jamais : une tâche écrit les trames dans l'ordre.
- Fermeture : `ws.close()` envoie une trame sans code (l'autre côté voit 1005), et `ws.close(code, raison)` un code valide avec au plus 123 octets de raison. `ws.readyState` se compare à `WebSocket.CONNECTING`, `OPEN`, `CLOSING` et `CLOSED`.
- `wss.clients` liste les connexions ouvertes dans l'ordre d'arrivée. On s'en sert avec `forEach`, `for...of` ou `.size`, y compris dans une route ou une fonction du fichier. `client !== ws` compare les connexions. Une connexion peut aussi être rangée dans un tableau partagé (`const sockets: WebSocket[] = []`) ou passée à une fonction typée `WebSocket`.
- Les variables partagées suivent les règles d'Express. Le handler de connexion et chaque listener s'exécutent d'un bloc, comme avec le fil unique de Node.js : ils verrouillent les variables qu'ils utilisent jusqu'à leur fin (`tokio::sync::Mutex`), et les relâchent entre deux événements.
- Le comportement est celui de ws 8. La mise à niveau contourne Express, donc ni morgan ni cors ne la voient. La poignée de main est vérifiée comme ws la vérifie : 405 pour une autre méthode que GET, 400 pour une clé, une version ou un `Upgrade` invalides, ou pour un autre chemin que `path`. Le premier sous-protocole demandé est accepté. Une trame refusée par ws envoie le même code de fermeture (1007 pour de l'UTF-8 invalide, 1002 pour une trame non masquée), puis déclenche `error` avec le même message (`Invalid WebSocket frame: invalid UTF-8 sequence`), puis `close` avec 1006. Sans listener `error`, le processus s'arrête avec le code 1, comme Node.js.

`tests/ws.test.ts` lance [chat.ts](examples/http/chat.ts) et deux autres serveurs sous Node.js et en natif, puis compare les messages reçus, les codes de fermeture, les erreurs, les réponses de poignée de main et la sortie du serveur. Restent hors périmètre, avec un diagnostic : les listeners `async`, `ws.once`, `ping` et `pong`, la requête de mise à niveau (`(ws, req)`), les clients WebSocket, les autres options de `WebSocketServer` et `noServer`. Les messages fragmentés et la compression `permessage-deflate` (désactivée par défaut côté serveur dans ws) ne sont pas testés.

### Socket.IO avec Express

Le compilateur accepte un serveur Socket.IO attaché à la valeur renvoyée par `app.listen`. La couche [socketioxide](https://docs.rs/socketioxide/0.19.2/socketioxide/) gère Engine.IO et le protocole Socket.IO sur le même port que les routes Axum.

```ts
import express from "express";
import { Server } from "socket.io";

const app = express();
app.get("/health", (req, res) => res.send("ready"));
const server = app.listen(3000);
const io = new Server(server);

io.on("connection", socket => {
  socket.emit("welcome", socket.id);
  socket.on("join", (room: string) => {
    socket.join(room);
    io.to(room).emit("joined", socket.id);
  });
});
```

[socket.ts](examples/http/socket.ts) ajoute `io.use`, vérifie un jeton de démonstration dans `socket.handshake.auth.token` et refuse les connexions si `CHAT_TOKEN` manque. Définis cette variable avant de lancer le serveur. Le client Socket.IO 4 se connecte avec `{ transports: ["websocket"], auth: { token } }`. Les salons de cet exemple sont ouverts à tous les clients admis.

- `socket.emit` répond à un client. `io.emit` diffuse à tous. `io.to(room).emit` inclut l’émetteur s’il est membre du salon. `socket.to(room).emit` l’exclut. `socket.leave(room)` quitte le salon.
- Déclare les écouteurs directement dans `io.on("connection", ...)`. Chaque événement porte un nom littéral et accepte au plus une donnée. Précise le type du paramètre pour recevoir un objet JSON via une interface locale. Sans annotation, le compilateur attend une chaîne. Le gestionnaire de `disconnect` ne reçoit aucun argument.
- Le périmètre testé couvre le namespace par défaut et un middleware de connexion en ligne. Les accusés de réception, les options personnalisées du serveur et les variables locales de connexion capturées par les écouteurs restent hors périmètre.

#### Diffusion entre processus avec PostgreSQL

[socketCluster.ts](examples/http/socketCluster.ts) utilise `io.adapter(createAdapter(pool))` avant le gestionnaire de connexion. Chaque serveur conserve ses propres salons et relaie les diffusions JSON aux autres serveurs Rust ou Node.js qui partagent la même base. Les réponses directes restent locales.

Prépare une base réservée à des applications de confiance. Crée une fois la table de l’[adaptateur PostgreSQL de Socket.IO](https://socket.io/docs/v4/postgres-adapter/) avec un compte autorisé.

```sql
CREATE TABLE socket_io_attachments (
  id bigserial UNIQUE,
  created_at timestamptz DEFAULT NOW(),
  payload bytea
);
```

Définis `CHAT_TOKEN` et `DATABASE_URL` dans chaque terminal. Compile avec `rust-ts build examples/http/socketCluster.ts -o chat`, puis lance par exemple `./chat "$DATABASE_URL" 3001` et `node --import tsx examples/http/socketCluster.ts "$DATABASE_URL" 3002` sous Bash. Utilise une URL de démonstration, car les arguments de commande peuvent être visibles localement.

Le serveur Rust réserve une connexion supplémentaire pour `LISTEN`. À partir de 8 000 octets, il stocke le paquet encodé en MessagePack dans la table et envoie son identifiant. Toutes les 30 secondes, il supprime les lignes de plus de 30 secondes. Les notifications manquées pendant une déconnexion ne sont pas rejouées. Seuls le canal et la table par défaut sont pris en charge.

### UUID, bcrypt et jetons JWT

[auth.ts](examples/auth.ts) illustre les trois bibliothèques. Définis `JWT_SECRET` dans l’environnement avant de lancer le programme. L’exemple utilise des identifiants de test.

```ts
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";

interface Claims {
  sub: string;
  exp: long;
}

export async function main(): Promise<void> {
  const secret = process.env.JWT_SECRET || "";
  const id = randomUUID();
  const token = jwt.sign({ sub: id }, secret, { expiresIn: "15m" });
  const claims = jwt.verify(token, secret, { algorithms: ["HS256"] }) as Claims;
  const hash = await bcrypt.hash("exemple", 10);
  const matches = await bcrypt.compare("exemple", hash);
  console.log(claims.sub === id, matches);
}
```

- `crypto.randomUUID()`, l’import nommé `randomUUID` depuis `crypto` ou `node:crypto` et `v4` depuis `uuid` génèrent une chaîne UUID v4. Les options et les tampons de sortie restent hors périmètre.
- `bcrypt.hash` reçoit une chaîne et un coût entier. `bcrypt.compare` reçoit une chaîne et un hachage. Les deux appels avec `await` passent par `spawn_blocking` de Tokio. Les variantes `hashSync` et `compareSync` s’exécutent sur le fil courant.
- `jwt.sign` accepte un objet et une clé texte non vide. Seul HS256 est pris en charge. L’option littérale `expiresIn` accepte un nombre entier de secondes ou une durée comme `"15m"`, `"1h"` ou `"7d"`. Sans cette option ni champ `exp`, le jeton n’expire pas.
- `jwt.verify` vérifie la signature et les dates `exp` et `nbf` lorsqu’elles existent. Indique une interface locale pour le résultat. Une erreur de vérification peut être interceptée dans `try/catch`. Les options de validation d’audience et d’émetteur, les clés asymétriques et les callbacks ne sont pas pris en charge.

### PostgreSQL avec pg

```ts
import pg from "pg";

interface User {
  id: int;
  name: string;
}

export async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: process.argv[2] });
  await pool.query("INSERT INTO users (name) VALUES ($1), ($2)", ["Ada", "Linus"]);

  const client = await pool.connect();
  await client.query("BEGIN");
  await client.query("INSERT INTO users (name) VALUES ($1)", ["Grace"]);
  await client.query("COMMIT");
  client.release();

  const result = await pool.query("SELECT id, name FROM users WHERE id > $1", [1]);
  const users = result.rows as User[];
  console.log("rows:", result.rowCount);
  await pool.end();
}
```

Le même fichier tourne sous Node.js avec le vrai paquet [pg](https://node-postgres.com) (`node --import tsx examples/db/run.mjs examples/db/users.ts <url>`). Il se compile aussi vers [SQLx](https://github.com/launchbadge/sqlx) : `rust-ts run examples/db/users.ts -- <url>`.

- `new pg.Pool({ connectionString })` devient un `sqlx::PgPool` paresseux, qui se connecte à la première requête comme pg. `await pool.end()` ferme le pool.
- Tu peux aussi écrire `new pg.Pool({ user, host, database, password, port, max: 10 })`. Les champs de connexion séparés acceptent également `application_name`. Choisis entre ces champs et `connectionString`. Dans les deux cas, `max` limite le nombre de connexions et `idleTimeoutMillis` règle leur durée d’inactivité (10 secondes par défaut, 0 pour désactiver ce délai).
- `connectionTimeoutMillis` règle le délai d’acquisition SQLx, qui inclut l’attente d’une connexion libre. SQLx applique son délai par défaut si l’option est absente. Pour 0, rust-ts utilise un délai fini de 2 147 483 647 ms (environ 25 jours). Le port doit être un entier entre 1 et 65535 et `max` un entier positif. Pour lire un port depuis l’environnement, utilise `Number(process.env.PGPORT || "5432")`.
- [pool.ts](examples/db/pool.ts) montre comment une méthode de classe peut annuler une transaction après une erreur SQL et rendre la connexion au pool dans `finally`.
- `await pool.query(sql, [a, b])` accepte des nombres, des chaînes, des booléens, des dates ou leurs `Option` (`NULL` pour `None`). Quand le SQL et le tableau sont littéraux, le compilateur vérifie le nombre de paramètres. Un littéral SQL sans paramètres peut contenir plusieurs instructions séparées par `;` pour les commandes sans lignes de résultat.
- Tu peux construire une instruction avec `sql += ...` et remplir un tableau typé avec `params.push(...)`. Garde les valeurs dans le tableau et insère uniquement les indices `$1`, `$2` dans le SQL. PostgreSQL vérifie alors les paramètres à l’exécution. Voir [search.ts](examples/db/search.ts).
- Pour mélanger les types dans un même tableau de paramètres, déclare une union : `type SqlValue = string | int | double | boolean | Date | undefined`, puis `let params: SqlValue[] = []`. Tu peux aussi écrire l'union directement : `(string | int | undefined)[]`. Comme pg, rust-ts envoie alors chaque valeur sous forme de texte, échappé et sans type déclaré : `undefined` devient `NULL` et une date suit le format local de pg (`2026-01-05T10:30:15.007+01:00`). PostgreSQL déduit le type de chaque `$n` à partir du SQL. Il renvoie les mêmes erreurs que sous Node.js, par exemple `bind message supplies 2 parameters, but prepared statement "" requires 1` ou `invalid input syntax for type integer: "many"`. Ces unions ne sont acceptées que dans un fichier qui importe `pg`. Voir [filters.ts](examples/db/filters.ts).
- Place `pool.on("error", err => { console.error(err.message); })` juste après la déclaration du pool. La fonction fléchée synchrone peut recevoir l’erreur et ne doit pas capturer de variable locale. SQLx teste la connexion inactive à sa prochaine acquisition. Si ce test échoue, le gestionnaire reçoit l’erreur et le pool remplace la connexion. Sans nouvelle acquisition, il n’y a pas de notification. Selon le système, le message peut décrire la fermeture de la socket au lieu de reprendre le texte de PostgreSQL. Voir [idle.ts](examples/db/idle.ts).
- Transactions : `const client = await pool.connect()` réserve une connexion du pool. `client.query("BEGIN")`, `"COMMIT"` et `"ROLLBACK"` s'y exécutent, puis `client.release()` la rend au pool. Un pool (`pg.Pool`) ou un client (`pg.PoolClient`) peut être passé à une fonction.
- `res.json(result.rows)` renvoie les lignes sans interface, dans l’ordre des colonnes du `SELECT`. Voir la route `/catalog` de [api.ts](examples/db/api.ts). Les colonnes `BIGINT` et `NUMERIC` restent des chaînes, `NULL` devient `null` et `JSON` ou `JSONB` conserve sa structure. Le décodeur accepte aussi les entiers, flottants, booléens, textes, dates, horodatages, `BYTEA` et les tableaux simples de `INT4`, `TEXT`, `VARCHAR` ou `BOOL`. Pour un autre type, utilise un cast SQL vers `text`. Lire `result.rows.length` ne décode aucune colonne.
- `result.rows as User[]`, ou `const users: User[] = result.rows`, décode chaque ligne par nom de colonne dans une interface locale (`#[derive(sqlx::FromRow)]`). Les champs acceptés sont `int`, `long`, `double`, `boolean`, `string`, `Date` et leurs tableaux (sauf `Date`). Un champ optionnel reçoit une colonne qui peut être `NULL`.
- `result.rowCount` donne le nombre de lignes lues ou modifiées, et `result.rowCount ?? 0` est aussi accepté. Il est refusé après `CREATE`, `BEGIN` et les autres commandes pour lesquelles pg renvoie `null`.

La correspondance entre colonnes et champs se vérifie à l'exécution. Une colonne absente ou d'un autre type arrête le programme avec un message clair, par exemple `error: error occurred while decoding column "id": mismatched types`, alors que Node.js garde la valeur telle quelle. Hors d'un bloc `try`, une erreur SQL arrête aussi le programme, comme un rejet non géré sous Node.js. Dans un `try`, elle arrive au `catch` avec le message de PostgreSQL, comme une `DatabaseError` de pg (`e.name` vaut `"error"`). pg renvoie les colonnes `BIGINT` et `NUMERIC` sous forme de chaînes. En natif, un champ `long` reçoit un nombre : préfère `int` (avec `count(*)::int`, par exemple) pour un comportement identique. `new pg.Client`, `result.fields` et `query<T>()` restent hors périmètre, avec un diagnostic à la compilation. Les handlers Express `async` peuvent utiliser un pool partagé : voir [api.ts](examples/db/api.ts).

`tests/postgres.test.ts` démarre un PostgreSQL 16 dans Docker sur un port libre. Il lance aussi [api.ts](examples/db/api.ts) sous Node.js et en natif, compare les réponses (y compris 20 requêtes concurrentes), vérifie que `/safe` attrape l'erreur SQL de la même façon, puis que `/broken` arrête les deux serveurs. Il exécute [users.ts](examples/db/users.ts) (écriture validée, puis `ROLLBACK`) et [books.ts](examples/db/books.ts) (`RETURNING`, `UPDATE`, colonne `NULL`) sous Node.js et en natif, puis compare les sorties. Sans Docker, ces tests sont ignorés.

#### Dates dans PostgreSQL

```ts
interface Event {
  id: int;
  title: string;
  starts: Date;
  ends?: Date;
}

async function eventsFrom(pool: pg.Pool, from: Date): Promise<Event[]> {
  const result = await pool.query("SELECT id, title, starts, ends FROM events WHERE starts >= $1 ORDER BY starts", [from]);
  return result.rows as Event[];
}
```

Rust généré :

```rust
#[allow(dead_code)]
#[derive(sqlx::FromRow)]
struct Event {
    id: i32,
    title: String,
    starts: crate::RustTsDate,
    ends: Option<crate::RustTsDate>,
}

async fn events_from(pool: &sqlx::PgPool, from: crate::RustTsDate) -> Vec<Event> {
    let result = crate::RustTsPgResult::rows(sqlx::query("SELECT id, title, starts, ends FROM events WHERE starts >= $1 ORDER BY starts").bind(from).fetch_all(pool).await);
    result.decode::<Event>()
}
```

- Un champ `Date` (ou `Date | undefined` pour une colonne `NULL`) reçoit une colonne `TIMESTAMPTZ`, `TIMESTAMP` ou `DATE`, lue comme pg la lit : `TIMESTAMPTZ` donne l'instant, `TIMESTAMP` sans fuseau et `DATE` sont l'heure locale de la machine (`DATE '2026-12-26'` est le 26 à minuit, heure locale). Les microsecondes sont tronquées à la milliseconde.
- Une `Date` en paramètre part comme l'instant exact, un `timestamptz`. C'est exact pour une colonne `TIMESTAMPTZ`. Pour une colonne `TIMESTAMP` ou `DATE`, PostgreSQL la convertit avec le fuseau du serveur, alors que pg envoie l'heure locale du client : quand le serveur est en UTC (comme dans Docker) et la machine en UTC+1, `2026-12-26T23:30:00Z` est stocké `2026-12-26 23:30:00` en natif et `2026-12-27 00:30:00` par pg. Préfère `TIMESTAMPTZ` pour les dates envoyées par le programme.
- Une date invalide en paramètre fait échouer la requête, comme avec pg (le message diffère). Les tableaux de dates restent hors périmètre.
- Au niveau du module, `pg.types.setTypeParser(pg.types.builtins.DATE, value => value)` conserve la date civile en texte, sans conversion de fuseau horaire. Utilise un champ `string` ou `string | undefined` dans les interfaces. Cette règle vaut aussi pour les lignes JSON sans interface et s’applique à tous les pools du programme. L’import nommé `types` et l’identifiant numérique `1082` sont acceptés. Les horodatages conservent leur décodage habituel. Voir la route `/calendar` de [api.ts](examples/db/api.ts).

[events.ts](examples/db/events.ts) se lance comme users.ts. `tests/pgDates.test.ts` le compare à pg, sur le PostgreSQL donné par la variable `RUST_TS_PG_URL`, ou sinon dans Docker.

### Modèles HTML avec Handlebars

[handlebars.ts](examples/handlebars.ts) écrit une facture en HTML avec l'API du package `handlebars` :

```ts
import Handlebars from "handlebars";

interface Line { name: string; price: double }

Handlebars.registerHelper("money", (value: double) => value.toFixed(2) + " €");
const page = Handlebars.compile("<h1>{{title}}</h1>{{#each lines}}<p>{{name}} : {{money price}}</p>{{/each}}");

const lines: Line[] = [{ name: "Thé <vert>", price: 2.5 }];
console.log(page({ title: "Facture", lines }));
// <h1>Facture</h1><p>Thé &lt;vert&gt; : 2.50 €</p>
```

- Le modèle est lu une seule fois, à l'exécution : il peut venir d'un fichier (`Handlebars.compile(readFileSync("facture.hbs", "utf8"))`) ou d'une base de données. Une constante qui contient un modèle est partagée entre les routes Express sans annotation. Pour un champ de classe ou un paramètre, son type est `HandlebarsTemplateDelegate`.
- Dans un modèle : `{{x}}`, `{{{x}}}`, `{{#if}}`, `{{else if}}`, `{{#unless}}`, `{{#each}}` avec `@index`, `@key`, `@first` et `@last`, `{{#with}}`, `{{lookup}}`, `@root`, `../`, `{{> partial}}`, les expressions entre parenthèses, les commentaires et `~`. Les sauts de ligne sont ceux de Node.js.
- `registerHelper` reçoit un nom écrit dans l'appel et une fonction fléchée, ou une fonction du haut du fichier. Elle devient une fonction Rust : elle ne peut donc pas lire les variables locales d'une autre fonction. Si le modèle lui donne une valeur d'un autre type, ou n'en donne pas, tu obtiens une erreur (`the helper money expects a number as its argument 1, not x`), alors que Node.js continue avec cette valeur.
- Handlebars ajoute toujours un objet `options` à la fin des arguments. En Node.js, un paramètre facultatif ou avec une valeur par défaut reçoit donc cet objet quand le modèle ne donne rien. rust-ts l'ignore, et utilise `undefined` ou la valeur par défaut.
- Une erreur du modèle arrive quand tu l'utilises, et `try/catch` l'intercepte. Dans une route Express, sans `try`, elle donne une réponse 500. Un `throw` dans une fonction de `registerHelper` arrête le programme.
- Une date dans les données est refusée : donne son texte (`toISOString()` ou `toLocaleDateString(...)`).
- Ne sont pas encore pris en charge : les blocs définis par le programme (`options.fn`), `{{#> partial}}`, les décorateurs, `Handlebars.create()` et les options de `compile` autres que `noEscape`.

### Fichiers CSV avec papaparse

[csvExport.ts](examples/csvExport.ts) écrit et lit du CSV avec l'API du package `papaparse` :

```ts
import Papa from "papaparse";

interface Line { name: string; price: double }

const lines: Line[] = [{ name: "Thé; vert", price: 2.5 }];
const text = Papa.unparse(lines, { delimiter: ";" });       // name;price  puis  "Thé; vert";2.5

const result = Papa.parse<Line>(text, { header: true, skipEmptyLines: true, dynamicTyping: { price: true } });
for (const line of result.data) console.log(line.name, line.price);
```

**Écrire**

- `Papa.unparse` reçoit des objets, des `Record`, des tableaux, ou `{ fields, data }` pour choisir les titres. Ses options : `delimiter`, `newline`, `header`, `columns`, `quotes`, `quoteChar`, `escapeChar`, `skipEmptyLines` et `escapeFormulae`.
- Pour Excel en français, utilise `delimiter: ";"` et ajoute `Papa.BYTE_ORDER_MARK` au début du texte : les accents s'affichent alors correctement. `escapeFormulae: true` empêche un texte comme `=1+1` de devenir une formule.
- papaparse prend les colonnes dans la première ligne. Si un champ de l'interface est optionnel, rust-ts te demande donc d'écrire `columns`, pour qu'une colonne ne disparaisse pas. Sans `columns`, les colonnes sont dans l'ordre de l'interface.
- Dans une route Express : `res.attachment("lignes.csv").send(text)` pose le type et le nom du fichier.

**Lire**

- `Papa.parse<T>` demande le type des lignes : une interface ou un `Record<string, string>` avec `header: true`, un tableau (`string[]`) sans cette option. Le séparateur et les fins de ligne sont devinés comme dans papaparse. `result.errors` et `result.meta` ont les mêmes valeurs.
- Autres options : `delimiter`, `newline`, `quoteChar`, `escapeChar`, `dynamicTyping`, `skipEmptyLines`, `comments`, `preview`, `transform` et `transformHeader`.
- Sans `dynamicTyping`, papaparse donne des textes, même si l'interface annonce un nombre. rust-ts refuse donc un champ numérique sans cette option, et un champ texte avec elle : écris `dynamicTyping: { price: true }`, avec les seules colonnes à convertir.
- Une valeur qui n'a pas le type de sa colonne donne une erreur que `try/catch` intercepte : `data[2].price: expected a number, not "abc"`. Node.js garderait le texte. Une colonne absente donne aussi une erreur, sauf si le champ est optionnel. Une ligne vide à la fin du fichier compte comme une ligne : utilise `skipEmptyLines: true`.
- Ne sont pas pris en charge : la lecture par morceaux (`step`, `chunk`), `download`, `worker`, et les dates, à lire comme des textes.

### Classeurs Excel avec exceljs

[excelExport.ts](examples/excelExport.ts) crée un classeur avec l'API du package `exceljs` :

```ts
import ExcelJS from "exceljs";

interface Sale { product: string; price: double }

const sales: Sale[] = [{ product: "Thé", price: 2.5 }, { product: "Tasse", price: 4 }];
const book = new ExcelJS.Workbook();
const sheet = book.addWorksheet("Ventes", { views: [{ state: "frozen", ySplit: 1 }] });
sheet.columns = [
  { header: "Produit", key: "product", width: 20 },
  { header: "Prix", key: "price", width: 12, style: { numFmt: '#,##0.00 "€"' } },
];
sheet.getRow(1).font = { bold: true };
for (const sale of sales) sheet.addRow(sale);          // chaque champ va dans la colonne de même clé
sheet.getCell("B4").value = { formula: "SUM(B2:B3)" };
await book.xlsx.writeFile("ventes.xlsx");
```

**Ce que tu peux écrire**

- Dans une cellule : un texte, un nombre, un booléen, une date, `{ formula, result }`, `{ text, hyperlink, tooltip }`, `{ richText }` ou `{ error }`. Une ligne est un tableau, un objet, une interface ou un `Record`.
- Les styles d'une cellule, d'une ligne ou d'une colonne : `font`, `fill` (dégradés compris), `border`, `alignment`, `numFmt`, `protection`.
- La feuille : `mergeCells`, `autoFilter`, `views` (volets figés, zoom, quadrillage), `dataValidation`, `addConditionalFormatting`, la largeur, le plan et le masquage des lignes et des colonnes, `pageSetup`, `headerFooter`, les sauts de page.
- `eachSheet`, `eachRow` et `eachCell` parcourent le classeur. Une fonction peut recevoir `ExcelJS.Worksheet`, `ExcelJS.Row` ou `ExcelJS.Cell`, et une constante peut avoir le type `Partial<ExcelJS.Font>`.

**Dans une route Express**, envoie le fichier sans l'écrire sur le disque :

```ts
res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
res.setHeader("Content-Disposition", 'attachment; filename="ventes.xlsx"');
res.send(await book.xlsx.writeBuffer());
```

Une fonction qui renvoie ce fichier a le type `Promise<ExcelJS.Buffer>`.

**À savoir**

- Une option inconnue est refusée à la compilation (`the option bolt of font is not supported`). exceljs l'ignorerait.
- Les erreurs d'exceljs, comme deux feuilles du même nom ou des cellules déjà fusionnées, ont le même message et `try/catch` les intercepte.
- Une formule sans `result` est calculée par Excel à l'ouverture du fichier.
- Un nombre `NaN` ou infini s'affiche `#NUM!` dans la cellule.

#### Lire un classeur

[excelImport.ts](examples/excelImport.ts) lit une liste de prix, la vérifie, puis remplit un modèle :

```ts
const book = new ExcelJS.Workbook();
await book.xlsx.readFile("prix.xlsx");                 // ou load(fichier), avec un Buffer
const sheet = book.worksheets[0];
sheet.eachRow((row, number) => {
  const value = row.getCell(2).value;
  if (typeof value === "number") console.log(number, value * 2);           // un double
  else if (typeof value === "string") console.log(number, value.trim());   // un texte
  else if (value instanceof Date) console.log(number, value.toISOString());
  else if (value === null) console.log(number, "vide");
});
```

- Le type d'une cellule n'est connu qu'à l'exécution. Un test le prouve, comme en TypeScript : dans la branche, après un `return` ou un `continue`, et dans `&&` et `? :`. Le compilateur refuse `value.trim()` sans test.
- `cell.text` donne le texte de n'importe quelle cellule, et `cell.result` le résultat d'une formule. Tu peux aussi écrire `String(value)`, `Number(value)`, `value ?? ""` ou `` `${value}` ``.
- `value as string`, `as double`, `as int`, `as boolean` et `as Date` vérifient la cellule. Un autre contenu lève une erreur que `try/catch` intercepte (`the cell holds a text, not a number`). Node.js ne vérifie pas un cast.
- Une cellule vide vaut `null`. C'est le seul endroit où rust-ts accepte `null`, et seulement dans un fichier qui importe `exceljs`.
- Un classeur lu se modifie et s'enregistre : c'est un modèle dont tu remplis les cellules. Les styles se copient (`cell.style = model.style`, `{ ...cell.font, bold: true }`).

Dans une route, lis le fichier envoyé par un formulaire, avec une taille maximale :

```ts
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

app.post("/import", upload.single("file"), async (req, res) => {
  const file = req.file;
  if (!file) { res.status(400).json({ error: "no file" }); return; }
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(file.buffer as unknown as ExcelJS.Buffer);   // le cast que demandent les types d'exceljs
  res.json({ rows: book.worksheets[0].rowCount });
});
```

Pour envoyer un classeur au navigateur, écris-le dans la réponse de la route. `res.end()` n'est pas obligatoire après :

```ts
app.get("/sales.xlsx", async (req, res) => {
  const book = makeBook();
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", "attachment; filename=sales.xlsx");
  await book.xlsx.write(res);
});
```

> **Attention :** enregistrer un classeur lu perd ce que rust-ts ne connaît pas encore : les formes dessinées, les segments et les graphiques récents d'Excel, comme la cascade ou la carte. Garde le fichier d'origine.

#### Images, notes et protection

```ts
const logo = book.addImage({ filename: "logo.png", extension: "png" });   // ou { buffer } ou { base64 }
sheet.addImage(logo, "A1:B4");                                            // l'image remplit ces cellules
sheet.addImage(logo, { tl: { col: 3, row: 0 }, ext: { width: 120, height: 60 } });   // une place et une taille en pixels

sheet.getCell("C2").note = "Hors taxes";
sheet.getCell("D2").note = { texts: [{ text: "Total\n", font: { bold: true } }, { text: "calculé par Excel" }] };

sheet.getCell("C3").protection = { locked: false };   // la seule cellule qui reste modifiable
await sheet.protect("secret", { formatColumns: true });
```

- Dans `tl` et `br`, les colonnes et les lignes commencent à 0, et `col: 1.5` est le milieu de la deuxième colonne. `sheet.addBackgroundImage(logo)` remplit le fond de la feuille.
- `cell.note` se lit aussi : un texte, un texte riche, ou `undefined` si la cellule n'a pas de note.
- Un classeur lu puis enregistré garde ses images, ses notes et la protection de ses feuilles.
- La protection évite les erreurs de saisie. Elle ne chiffre pas le fichier : n'y cache pas de données secrètes.
- `addImage({ filename })` lit le fichier tout de suite, et `try/catch` intercepte son erreur. `exceljs` ne le lit qu'à l'écriture du classeur.

Le programme complet est dans [examples/excelParts.ts](examples/excelParts.ts).

#### Insérer des lignes, nommer des cellules

```ts
sheet.insertRow(2, ["Bureau", 180.5], "i");                          // "i" : le style de la ligne au-dessus, "o" : de celle du dessous
sheet.insertRows(3, lines.map(l => [l.name, l.price]), "i+");        // "+" : aussi le style des cellules vides
sheet.spliceRows(5, 2);                                              // supprime deux lignes
sheet.spliceColumns(2, 1, ["Prix", 10, 20]);                         // remplace une colonne
sheet.duplicateRow(4, 3, true);                                      // trois copies de la ligne 4
sheet.addRow(["Lampe", 32.25], "i");

book.definedNames.add("Devis!$D$2:$D$9", "montants");
sheet.getCell("D10").value = { formula: "SUM(montants)" };
sheet.getCell("D10").name = "total";
```

- Les styles, les notes, les listes de choix, les cellules fusionnées et les noms suivent leurs cellules. `exceljs` laisse les notes et les listes de choix à leur ancienne place, et perd des cellules fusionnées.
- Les formules, les images, les filtres et les mises en forme conditionnelles ne bougent pas, comme avec `exceljs`. Écris les formules après avoir inséré les lignes.

Le programme complet est dans [examples/excelRows.ts](examples/excelRows.ts).

#### Tableaux

Un tableau d'Excel a un en-tête avec des filtres, des lignes rayées et une ligne de totaux qu'Excel calcule :

```ts
const table = sheet.addTable({
  name: "Stock",
  ref: "A1",                                                  // la première cellule du tableau
  totalsRow: true,
  style: { theme: "TableStyleMedium9", showRowStripes: true },
  columns: [
    { name: "Article", totalsRowLabel: "Total", filterButton: true },
    { name: "Prix", totalsRowFunction: "average" },
    { name: "Stock", totalsRowFunction: "sum" },
  ],
  rows: articles.map(a => [a.name, a.price, a.stock]),
});

table.addRow(["Cuillère", 1.25, 80]);
table.removeRows(0, 1);
table.commit();                                               // écrit les changements dans la feuille
```

- Appelle `commit()` après `addRow`, `removeRows`, ou un changement de `ref`, `headerRow` ou `totalsRow`.
- `sheet.getTable("Stock")` donne le tableau, ou `undefined`. `sheet.removeTable("Stock")` enlève le tableau et garde ses cellules.
- Un classeur lu garde ses tableaux, et tu peux leur ajouter des lignes. Les lignes et les colonnes insérées dans un tableau l'agrandissent.
- Le nom d'un tableau sert dans les formules : `SUM(Stock[Prix])`. rust-ts refuse un nom qu'Excel refuserait, comme `Mon stock` ou `AB12`.

Le programme complet est dans [examples/excelTables.ts](examples/excelTables.ts).

#### Graphiques

`exceljs` ne sait pas faire de graphiques. rust-ts ajoute `addChart` aux feuilles :

```ts
sheet.addChart({
  type: "column",                                // bar, line, pie, doughnut, area, scatter
  title: "Ventes de 2026",
  categories: "A2:A13",
  series: [
    { name: "Nord", values: "B2:B13", color: { argb: "FF2E75B6" } },
    { name: "Sud", values: "C2:C13" },
  ],
  valueTitle: "Euros",
  range: "E2:L18",                               // la place du graphique sur la feuille
});
```

- Excel dessine le graphique à partir des cellules : il suit les valeurs que tu changes ensuite. `"Ventes!B2:B13"` prend les cellules d'une autre feuille.
- `stacked: true` empile les séries, et `stacked: "percent"` les ramène à 100 %.
- `legend` vaut `"right"`, `"left"`, `"top"`, `"bottom"` ou `"none"`. `labels: true` affiche les valeurs, et `labels: "percent"` les pourcentages d'un camembert. `categoryTitle` et `valueTitle` donnent un titre aux axes.
- Dans un nuage de points (`scatter`), `categories` contient les valeurs de x.
- Un classeur lu puis enregistré garde ses graphiques.
- Sous Node.js, le prélude affiche un avertissement et le classeur est écrit sans ses graphiques.

Pour que l'éditeur connaisse `addChart`, ajoute `"node_modules/rust-ts/prelude/exceljs.d.ts"` à `include` dans ton `tsconfig.json`. Le programme complet est dans [examples/excelCharts.ts](examples/excelCharts.ts).

#### Tableaux croisés dynamiques

`addPivotTable` résume les lignes d'une feuille. C'est aussi un ajout de rust-ts :

```ts
const data = book.addWorksheet("Ventes");
data.addRow(["Région", "Produit", "Année", "Montant"]);        // la ligne 1 donne les noms des champs
for (const v of ventes) data.addRow([v.region, v.produit, v.annee, v.montant]);

const summary = book.addWorksheet("Résumé");
summary.addPivotTable({
  source: data,
  rows: ["Région", "Produit"],
  columns: ["Année"],                                          // facultatif
  filters: ["Canal"],                                          // facultatif : une liste au-dessus du tableau
  values: [{ field: "Montant", metric: "sum", name: "Total", numFmt: "#,##0.00" }],
  at: "A3",
});
```

- `metric` vaut `sum` (par défaut), `count`, `average`, `max`, `min`, `product`, `countNums`, `stdDev`, `stdDevp`, `var` ou `varp`.
- Appelle `addPivotTable` après avoir rempli la source. Les totaux sont écrits dans les cellules, puis Excel les recalcule à l'ouverture du fichier.
- Les cellules que le tableau occupe doivent être vides. Sinon, `try/catch` intercepte l'erreur, comme pour un champ qui n'existe pas.
- Un classeur lu puis enregistré garde ses tableaux croisés. Excel les recalcule avec les lignes que tu as changées dans la plage source. Si tu ajoutes des lignes, utilise un tableau (`addTable`) comme source dans ton modèle : il s'agrandit.
- Un graphique croisé devient un graphique simple sur les mêmes cellules.
- Sous Node.js, le prélude affiche un avertissement et le classeur est écrit sans tableau croisé.

Le programme complet est dans [examples/excelPivots.ts](examples/excelPivots.ts).

Le texte d'une date (`cell.text`) est au format ISO, où Node.js écrit la date longue de JavaScript. Une formule partagée par plusieurs cellules est lue en entier dans chacune.

### Fichiers PDF avec puppeteer

[invoicePdf.ts](examples/invoicePdf.ts) fait une facture PDF à partir d'un modèle HTML, avec l'API du package `puppeteer` :

```ts
import puppeteer from "puppeteer";

const browser = await puppeteer.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: "load" });
  await page.pdf({
    path: "facture.pdf",
    format: "A4",
    printBackground: true,
    margin: { top: "20mm", bottom: "20mm", left: "15mm", right: "15mm" },
  });
} finally {
  await browser.close();
}
```

rust-ts utilise le navigateur installé sur la machine et ne télécharge rien. Il cherche dans cet ordre :

1. l'option `executablePath` de `launch` ;
2. la variable d'environnement `PUPPETEER_EXECUTABLE_PATH` ;
3. Chrome, Edge ou Chromium, à leur emplacement habituel.

Sur le même navigateur, le PDF est identique à celui de Node.js, aux dates et à quelques numéros internes de Chrome près.

- `page.pdf` prend les options de puppeteer : `path`, `format` ou `width` et `height`, `landscape`, `margin`, `scale`, `pageRanges`, `printBackground`, `displayHeaderFooter`, `headerTemplate`, `footerTemplate`, `preferCSSPageSize`, `omitBackground`, `tagged`, `outline`, `waitForFonts` et `timeout`. Il renvoie aussi les octets du fichier.
- Une page a aussi `goto`, `screenshot`, `setViewport`, `emulateMediaType`, `title`, `content`, `url`, `close`, `isClosed`, `setDefaultTimeout` et `setDefaultNavigationTimeout`. `goto` ne renvoie pas la réponse HTTP.
- `page.evaluate` est refusé : sa fonction est du JavaScript exécuté dans la page. Mets les valeurs dans le HTML, ou ajoute un `<script>` au modèle.
- Chaque appel s'attend avec `await`. Dans un serveur, les autres requêtes continuent pendant ce temps.
- Démarrer un navigateur est l'étape la plus lente. Un serveur gagne à en garder un ouvert, par exemple dans un champ de classe, et à ouvrir une page par PDF.
- Le navigateur s'arrête avec le programme, même sans `browser.close()` et même si le programme est tué. Dans ce dernier cas, son dossier temporaire reste sur le disque.
- Dans un conteneur Docker, Chrome demande souvent `args: ["--no-sandbox"]`. Ne le fais que pour du HTML de confiance.

Dans une route Express, envoie un `Buffer` :

```ts
const pdf = await page.pdf({ format: "A4" });
res.setHeader("Content-Type", "application/pdf");
res.send(Buffer.from(pdf));
```

Avec Express 4 sous Node.js, `res.send(pdf)` sans `Buffer.from` enverrait du JSON.

### Fichiers Word avec docx

[salesReport.ts](examples/salesReport.ts) écrit un rapport Word, avec l'API du package `docx` :

```ts
import { writeFileSync } from "node:fs";
import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun } from "docx";

const doc = new Document({
  sections: [{
    children: [
      new Paragraph({ text: "Ventes", heading: HeadingLevel.HEADING_1 }),
      new Paragraph({ children: [new TextRun({ text: "Total : ", bold: true }), new TextRun("26,50")] }),
      new Table({
        rows: ventes.map(v => new TableRow({
          children: [v.produit, `${v.quantite}`].map(t => new TableCell({ children: [new Paragraph(t)] })),
        })),
      }),
    ],
  }],
});
writeFileSync("ventes.docx", await Packer.toBuffer(doc));
```

Le contenu du fichier est celui que `docx` écrit avec Node.js, à la date et au nom interne des liens près. Word n'a pas besoin d'être installé.

- Les classes : `Document`, `Paragraph`, `TextRun`, `Table`, `TableRow`, `TableCell`, `Header`, `Footer`, `ImageRun`, `ExternalHyperlink`, `InternalHyperlink`, `Bookmark`, `FootnoteReferenceRun`, `EndnoteReferenceRun`, `TableOfContents`, `StyleLevel`, `PageBreak`, `ColumnBreak`, `Tab`, `CarriageReturn`, `NoBreakHyphen` et `SoftHyphen`.
- Les options : la mise en forme des textes et des paragraphes, les styles, les listes numérotées, les bordures, les cellules fusionnées, les sections, les marges, l'orientation, les colonnes, les numéros de page et les notes.
- Une option inconnue, ou d'un mauvais type, est refusée à la compilation. Une valeur fausse, comme la couleur `"red"`, donne la même erreur que `docx`, mais au moment de `Packer.toBuffer` et non à celui de `new`.
- Donne leur type aux options que tu passes à une fonction : `const gras: IRunOptions = { bold: true };`. Une liste qui mélange des objets s'écrit `let blocs: (Paragraph | Table)[] = [];`.
- Un objet de `docx` ne se lit pas et ne se modifie pas : donne-lui tout à sa création.
- `Packer.toBuffer` et `Packer.toBase64String` sont acceptés. Les commentaires, le suivi des modifications par texte, les équations, les graphiques, les thèmes et les polices incluses sont refusés avec un message.
- Word calcule les numéros de page de la table des matières quand il met les champs à jour : ajoute `features: { updateFields: true }`.

Dans une route Express :

```ts
res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
res.setHeader("Content-Disposition", 'attachment; filename="ventes.docx"');
res.send(await Packer.toBuffer(doc));
```

## Analyse TypeScript avec Oxc

Pour inspecter les appels du fichier d’entrée après résolution des imports et des types génériques, lance `rust-ts examples/modules/main.ts --typed-ast`. La commande écrit du JSON sur la sortie standard sans créer de fichier Rust ni lancer `rustc`.

Dans cet exemple, `withShipping` désigne `add` dans `math.ts`. Le champ `binding` de l’appel conserve le nom d’origine, le chemin absolu du module, le type de retour et les paramètres. L’appel `total(cart)` reçoit un `Vec<Item>` par emprunt partagé (`ref`). Les autres modes sont `mut` pour un emprunt mutable, `copy` pour une copie et `owned` pour un passage par valeur.

Les annotations couvrent les appels directs de fonctions, les fonctions importées ou accessibles via un namespace et les variables appelables. Les méthodes et les opérations intégrées ne sont pas encore annotées. Utilise `--ast` pour examiner la syntaxe sans charger les dépendances.

La CLI utilise `oxc-parser` pour toutes les commandes, y compris `--ast`. Oxc lit le TypeScript, fournit les positions des commentaires et signale les erreurs de syntaxe et de portée. [L’adaptateur](src/parser.ts) transforme son arbre en AST rust-ts, celui qu’affiche `--ast`. Le compilateur applique ensuite les règles du langage, déduit les emprunts et génère le Rust.

Une construction reconnue par Oxc doit encore avoir une traduction Rust pour être utilisable. La vérification complète des types TypeScript reste disponible avec `npx tsc -p examples` depuis le dépôt. Le paquet CLI utilise TypeScript uniquement pendant sa construction.

## Le langage

- Types précis via [prelude/rust-ts.d.ts](prelude/rust-ts.d.ts) : `int` (= `number`, i32), `long`, `double`, `float`, `i64`, `u8`...
- `let` = modifiable, `const` = immuable ; `export` = public ; `function main(): int` = code de sortie.
- Le compilateur refuse `null`, `any` et l’héritage de classes concrètes. Il accepte les [classes abstraites sans état](#classes-abstraites-sans-état). `undefined` est la valeur absente d’une `Option` : `T | undefined` s’écrit comme en TypeScript (voir [Valeurs optionnelles](#valeurs-optionnelles)), et `undefined` saute aussi un argument facultatif ou doté d’une valeur par défaut.
- `Option` / `Result` (`Some`, `None`, `Ok`, `Err`), `match(valeur, { Ok: (v) => ..., Err: (e) => ... })` avec gardes `when(test, bras)` et motifs imbriqués (voir [Gardes et motifs imbriqués](#gardes-et-motifs-imbriqués)), propagation `f().try()` (→ `?`) et les méthodes `map`, `andThen`, `okOr`, `mapErr`... (voir [Option et Result](#option-et-result)).
- Les commentaires du `.ts` sont conservés dans le `.rs` (`/** */` reste un commentaire de doc sur les fonctions, structs, champs et méthodes).
- Une interface de champs produit une structure. Une interface de méthodes produit un trait que les classes déclarent avec `implements`. Le compilateur vérifie les signatures et les accès aux membres privés.

Pour que l'éditeur reconnaisse les types rust-ts, place un `tsconfig.json` comme [examples/tsconfig.json](examples/tsconfig.json) à côté de tes fichiers.

## Calculs et valeurs par défaut

### Paramètres et conditions

```ts
function price(unit: int, count = 1, discount?: int): int {
  if (count < 0) {
    throw new Error(`Negative quantity: ${count}`);
  }
  const total = unit * count - (discount ?? 0);
  return total < 0 ? 0 : total;
}

console.log(price(12));                // 12
console.log(price(12, 3, 6));          // 30
console.log(price(12, undefined, 15)); // 0
```

Les fonctions, méthodes et constructeurs acceptent des paramètres facultatifs et des valeurs par défaut. Un paramètre comme `discount?: int` devient un `Option<i32>`. Pour `count = 1`, la fonction calcule le défaut seulement si l’argument manque. Les défauts peuvent utiliser les paramètres précédents et sont évalués avant les contrats. Une valeur fournie comme `0` ou `false` reste inchangée.

`constructor(private path: string, readonly size: int = 10) {}` déclare les champs et leur donne leur valeur, sans rien écrire dans le corps ([parameterProperties.ts](examples/parameterProperties.ts)). Un paramètre ou un champ peut être un `readonly T[]` ou un `ReadonlyArray<T>` : c'est TypeScript qui vérifie qu'on n'y écrit pas. `Number.isInteger(x)` teste un `double`.

`get total(): int { ... }` déclare une valeur calculée à chaque lecture : `order.total`, sans parenthèses ([getters.ts](examples/getters.ts)). En Rust, c'est une méthode. Une classe abstraite peut en déclarer un. Il faut écrire son type. Les getters statiques sont refusés.

`set balance(value: int) { ... }` exécute du code à chaque affectation ([setters.ts](examples/setters.ts)). `account.balance += 5` lit le getter, puis appelle le setter. En Rust, c'est la méthode `set_balance`. L'objet doit être déclaré avec `let`, comme pour modifier un champ. Un setter sans getter ne peut pas être lu.

`static next: int = 1` appartient à la classe : `Ticket.next` ([staticFields.ts](examples/staticFields.ts)).

- Un champ statique que rien ne modifie devient une constante Rust (`const CONFIG_MAX: i32 = 10;`), ou un `static` créé au démarrage pour un tableau, une `Map` ou un objet.
- Un nombre ou un booléen modifié devient un atomique, utilisable par tous les threads : `Ticket.next++` donne `TICKET_NEXT.fetch_add(1, Ordering::Relaxed)`. Sa valeur de départ est écrite en place.
- Un texte, un tableau ou un objet statique ne peut pas encore changer. Un bloc `static { ... }` est refusé.
- Si un autre fichier modifie le champ, sa classe doit le modifier aussi, par exemple dans une méthode statique.

Le constructeur peut appeler les méthodes et les setters de sa classe. Tous les champs doivent avoir leur valeur avant le premier appel : en Rust, un objet à moitié construit n'existe pas.

Le ternaire exige un booléen et évalue uniquement la branche choisie. Hors d'un bloc `try`, `throw new Error(message)` produit un `panic!` Rust et arrête le programme. Pour une erreur que l’appelant doit traiter, utilise `Result<T, E>` ou `try/catch`. Voir [defaults.ts](examples/defaults.ts).

### Valeurs optionnelles

```ts
function emailOf(contacts: Contact[], name: string): string | undefined {
  for (const c of contacts) {
    if (c.name === name) {
      return c.email;
    }
  }
  return undefined;
}

function describe(name: string, email: string | undefined): string {
  if (email !== undefined) {
    return `${name} <${email}>`;
  }
  return `${name} (no email)`;
}

function loudEmail(contacts: Contact[], name: string): string {
  const email = emailOf(contacts, name);
  if (email === undefined) {
    return "unknown";
  }
  return email.toUpperCase();
}
```

Rust généré (extrait) :

```rust
fn describe(name: &str, email: Option<String>) -> String {
    if let Some(email) = email.as_deref() {
        return format!("{name} <{email}>");
    }
    format!("{name} (no email)")
}

fn loud_email(contacts: &Vec<Contact>, name: &str) -> String {
    let Some(email) = email_of(contacts, name) else {
        return String::from("unknown");
    };
    email.to_uppercase()
}
```

- `T | undefined` devient `Option<T>`, pour une variable, un paramètre, un champ ou un type de retour. Là où une `Option` est attendue, une valeur devient `Some(valeur)` et `undefined` (ou `return;`) devient `None`, y compris dans un ternaire (`flag ? "yes" : undefined`) et dans un champ facultatif. Un paramètre `x: T | undefined` se passe par valeur, comme `x?: T`.
- `x === undefined` et `x !== undefined` deviennent `x.is_none()` et `x.is_some()`. Comparer à `undefined` une valeur qui n’est pas optionnelle est refusé.
- Comme TypeScript, un test rétrécit le type d’une variable locale : dans `if (x !== undefined) { ... }` (aussi en `else if`), `x` est la valeur elle-même (`if let Some(x) = x`), et après `if (x === undefined) { return ...; }` elle l’est dans la suite du bloc (`let Some(x) = x else { ... };`). Le bloc doit sortir (`return`, `throw`, `break` ou `continue`). Une variable modifiée n’est pas rétrécie.
- `T | null` et les unions plus larges (`string | int | undefined`) ne sont pas encore pris en charge.

Voir [optional.ts](examples/optional.ts), comparé à Node.js par `tests/optional.test.ts`.

### Chaînage optionnel

```ts
// La ville d'un client, ou "unknown".
function city(customer: Customer | undefined): string {
  return customer?.address?.city ?? "unknown";
}

// Le premier total d'une requête : 0 quand il n'y a aucune ligne.
function firstTotal(rows: Row[]): int {
  return rows[0]?.total ?? 0;
}

notify?.(customer.name);
const lyon = customer.address?.city === "Lyon";
```

Le compilateur génère :

```rust
// La ville d'un client, ou "unknown".
fn city(customer: Option<Customer>) -> String {
    match customer.as_ref().and_then(|customer| customer.address.as_ref().map(|address| address.city.clone())) { Some(value) => value, None => String::from("unknown") }
}

// Le premier total d'une requête : 0 quand il n'y a aucune ligne.
fn first_total(rows: &Vec<Row>) -> i32 {
    rows.get(0).map(|row| row.total).unwrap_or(0)
}

if let Some(notify) = notify.as_ref() { notify(&customer.name); }
let lyon = customer.address.as_ref().is_some_and(|address| address.city == "Lyon");
```

- Chaque `?.` teste sa valeur une seule fois, puis le reste de la chaîne lit cette valeur : `map`, ou `and_then` quand la suite est elle-même optionnelle. Un champ, une méthode (`u?.name.toUpperCase()`), une longueur, un indice (`xs?.[0]`) et un appel (`cb?.(1)`) peuvent suivre.
- Une valeur rangée (variable, champ) est empruntée avec `.as_ref()`, sans copie. Le résultat de `find` aussi : `xs.find(...)?.name` ne copie que le nom.
- `rows[0]?.total` lit l'élément avec `rows.get(0)` : au-delà de la fin du tableau, la valeur est `undefined` comme en JavaScript, au lieu d'arrêter le programme.
- `a?.city === "Lyon"` compare dans la chaîne (`is_some_and`) ; `!==` en est la négation, car `undefined` diffère de toute valeur.
- Un appel optionnel en instruction (`cb?.(1);`, `logger?.info("x");`) devient `if let Some(cb) = ...`. Un callback facultatif omis s'écrit `None::<fn(i32) -> ()>`, un type que rustc sait nommer.
- `?.` sur une valeur qui n'est jamais `undefined` (`u.name?.trim()`) lit simplement la chaîne.
- Une valeur optionnelle se teste aussi dans une condition (`if (u?.active)`), voir la section suivante. Utilise `??` pour donner une valeur par défaut. `x ??= valeur` affecte `x` s'il est absent, `x ||= valeur` s'il est faux, et `x &&= valeur` s'il est vrai ([smallForms.ts](examples/smallForms.ts)). Ce sont des instructions : écris-les sur leur propre ligne, avec une cible sans appel de fonction.

Essaie `rust-ts run examples/optionalChain.ts`. Le même programme tourne sous Node.js avec `node --import tsx examples/optionalChain.ts`. `examples/http/profiles.ts` lit des clients et des adresses qui peuvent manquer dans des routes Express ; `tests/optionalChain.test.ts` compare les deux exemples à Node.js.

### Valeurs optionnelles dans les conditions

```ts
// Le nom affiché : le surnom quand il n'est pas vide.
function displayName(account: Account): string {
  const nickname = account.nickname;
  if (nickname) {
    return nickname.toUpperCase();
  }
  return account.email;
}

function describe(id: int): string {
  const account = findAccount(id);
  if (!account) {
    return `no account ${id}`;
  }
  const score = account.score;
  // Un score de 0 compte comme pas de score, comme en JavaScript.
  if (!score) {
    return `${account.email}: no score`;
  }
  return `${account.email}: score ${score}`;
}

const regular = visits !== undefined && visits > 1;
console.log("nickname:", account.nickname);
```

Le compilateur génère :

```rust
// Le nom affiché : le surnom quand il n'est pas vide.
fn display_name(account: &Account) -> String {
    let nickname = account.nickname.clone();
    if let Some(nickname) = nickname.as_deref().filter(|&nickname| !nickname.is_empty()) {
        return nickname.to_uppercase();
    }
    account.email.clone()
}

fn describe(id: i32) -> String {
    let Some(account) = find_account(id) else {
        return format!("no account {id}");
    };
    // Un score de 0 compte comme pas de score, comme en JavaScript.
    let Some(score) = account.score.filter(|&score| score != 0.0 && !score.is_nan()) else {
        return format!("{}: no score", account.email);
    };
    format!("{}: score {score}", account.email)
}

let regular = visits.is_some_and(|visits| visits > 1);
println!("nickname: {}", crate::rust_ts_shown(&account.nickname));
```

- Dans une condition (`if`, `while`, ternaire, `!`, `&&`, `||`), une valeur optionnelle est vraie comme en JavaScript : un objet ou un tableau présent, une chaîne non vide, un nombre différent de 0 et de NaN, `true`. Une valeur qui n'est pas optionnelle suit la même règle : `if (!nom)` devient `if nom.is_empty()`, `while (liste.length)` devient `while !liste.is_empty()`, `if (n)` devient `if n != 0`. `!!x`, `Boolean(x)` et `xs.filter(Boolean)` fonctionnent aussi. Un tableau ou un objet non optionnel est toujours vrai, même vide : `if (liste)` est refusé, écris `if (liste.length)`. Voir [plainConditions.ts](examples/plainConditions.ts).
- La fonction de `filter`, `some`, `every`, `find` et des méthodes voisines suit cette règle : `users.filter(u => u.name)` garde les noms non vides. Une valeur optionnelle se compare aussi avec une valeur ordinaire : `user.age === age` devient `user.age == Some(age)`. Voir [predicates.ts](examples/predicates.ts).
- La variable testée contient sa valeur là où TypeScript la rétrécit : dans la branche de `if (x)` et de `x ? a : b` (`if let Some(x) = ...`), après `if (!x) return ...;` (`let Some(x) = ... else`), et dans les opérandes qui suivent `x &&`, `x !== undefined &&`, `!x ||` ou `x === undefined ||` (`is_some_and`, `is_none_or`). Quand la branche ne lit pas la variable, le test reste simple : `u.is_some()`.
- `console.log(x)` et `${x}` affichent la valeur ou `undefined`, comme Node.js, au lieu de `Some(...)` / `None`, même pour une `Option<T>` écrite avec `Some(1)`. L'enveloppe `rust_ts_shown` (module `rust_ts/optional.rs`) n'alloue rien.
- `res.json` omet la clé d'une valeur `undefined`, comme `JSON.stringify` : les champs optionnels d'une interface reçoivent `#[serde(skip_serializing_if = "Option::is_none")]`, et un littéral objet ajoute la clé seulement quand la valeur est présente, dans l'ordre des clés. Dans un tableau, `undefined` devient `null`, comme en JavaScript. Une réponse entière optionnelle (`res.json(u?.name)`) reste refusée.
- `a || b` hors d'une condition donne une valeur, comme en JavaScript : `a` quand il est vrai, sinon `b`. `name || "anonyme"` avec `name: string | undefined` est un `string` (`match name { Some(value) if !value.is_empty() => value, _ => String::from("anonyme") }`) ; `n || 50` remplace 0, `x || 1.5` remplace 0 et NaN ; `a || b || "z"` essaie `a`, puis `b`, puis `"z"`. `b` n'est évalué que si `a` est faux. Un tableau ou un objet qui n'est pas optionnel est toujours vrai : `||` y est refusé. Entre booléens, `||` garde son sens.
- Un champ se rétrécit comme une variable : après `if (!req.user) return ...;`, `req.user.id` lit la valeur (`let Some(user) = req.user.as_ref() else { ... };`), et `if (u.home !== undefined && u.home.city !== undefined)` donne deux `if let`. Deux valeurs testées ensemble donnent `if let (Some(a), Some(b)) = (a, b)`. Si le champ change ensuite (`u.nick = undefined;`, `this.clear()`), la valeur lue avant le changement est une copie.
- Une valeur calculée une seule fois se relit juste après : `if (this.cache === undefined) { this.cache = this.load(); } return this.cache;`. Le Rust ajoute `let Some(cache) = self.cache.as_deref() else { unreachable!() };`. C'est pareil après `u.nick = "ada";` et pour une variable locale. Voir [cachedValues.ts](examples/cachedValues.ts).
- Reste à venir : modifier sur place un tableau facultatif (`u.tags.push("x")`), et un champ lu dans une fonction fléchée, que TypeScript ne rétrécit pas non plus.

Essaie `rust-ts run examples/truthiness.ts` et `rust-ts run examples/optionalFields.ts`. Le même programme tourne sous Node.js avec `node --import tsx examples/truthiness.ts`. `examples/http/accounts.ts` teste un compte absent, une requête vide et des champs `undefined` dans des routes Express ; `tests/truthiness.test.ts` compare les deux exemples à Node.js.

### Erreurs et try/catch

```ts
function parseConfig(text: string): Config {
  const config: Config = JSON.parse(text);
  if (config.retries < 0) {
    throw new RangeError("retries must not be negative");
  }
  return config;
}

try {
  const config = parseConfig(text);
  console.log("ok:", config.name);
} catch (e) {
  if (e instanceof SyntaxError) console.log("invalid JSON:", (e as Error).message);
  else console.log("rejected:", String(e));
} finally {
  console.log("checked");
}
```

`try`, `catch (e)`, `catch` sans variable et `finally` fonctionnent comme en JavaScript. Le bloc `catch` reçoit :

- les erreurs de `throw new Error(message)`, et aussi de `TypeError`, `RangeError` et `SyntaxError` ;
- celles de `JSON.parse` et de `response.json()` (`SyntaxError` avec le message de V8, par exemple `Unexpected token 'b', "bad" is not valid JSON`) ;
- celles de `readFile` (`ENOENT: no such file or directory, open '...'`), de `fetch` (`TypeError: fetch failed`) et des requêtes pg ;
- les erreurs des fonctions, des méthodes et des constructeurs appelés dans le bloc `try`, quelle que soit la profondeur, même s'ils viennent d'un autre module. Voir [methodErrors.ts](examples/methodErrors.ts) ;
- celles des callbacks de tableaux : `map`, `filter`, `forEach`, `some`, `every`, `find`, `findIndex`, `findLast`, `findLastIndex`, `reduce` et `reduceRight`. Le parcours s'arrête à la première erreur ; en Rust, la méthode devient alors une boucle. Voir [callbackErrors.ts](examples/callbackErrors.ts) ;
- celles des callbacks que tu donnes à tes propres fonctions, méthodes et constructeurs : `total(lines, line => check(line))` ou `total(lines, check)`. La fonction qui reçoit le callback n'a rien à prévoir. Voir [functionCallbacks.ts](examples/functionCallbacks.ts) ;
- celles des fonctions fléchées gardées dans un `const` : `const check = (n: int): int => ...`. Voir [arrowErrors.ts](examples/arrowErrors.ts) ;
- celles d'une fonction renvoyée par une autre : `const check = between(1, 10); check(12);`. Voir [returnedErrors.ts](examples/returnedErrors.ts) ;
- celles des fonctions rangées dans un champ, une liste ou une `Map` : `rule.check(x)`, `handlers[0](x)`. Les fonctions `async` rangées aussi : `await step.run(x)`. Voir [storedErrors.ts](examples/storedErrors.ts) et sa version [async](examples/async/storedErrors.ts).

Dans le `catch`, `(e as Error).message`, `e.name`, `String(e)` (`"RangeError: ..."`), `` `${e}` `` et `e instanceof Error` (ou `TypeError`...) donnent les mêmes valeurs que sous Node.js. `throw e` relance l'erreur vers le `try` englobant. `console.log(e)` est refusé, car Node.js y ajoute la pile d'appels : affiche `String(e)`.

Une erreur peut porter des champs, comme `status` et `code` dans un serveur. Une interface `extends Error` les déclare, tous optionnels, car un `catch` peut recevoir n'importe quelle erreur :

```ts
interface HttpError extends Error {
  status?: int;
  code?: string;
}

const fail = (status: int, code: string, message: string): HttpError =>
  Object.assign(new Error(message), { status, code });

try {
  throw fail(404, "NOT_FOUND", "commande inconnue");
} catch (e) {
  const err = e as HttpError;
  console.log(err.status ?? 500, err.message);
}
```

Un champ est un texte, un nombre, un booléen ou un tableau de ces types. En Rust, il s'ajoute au type d'erreur de `rust_ts/error.rs`. Si tu déclares `code?: string`, il contient aussi le code des erreurs de pg (`"23505"`) et de `readFile` (`"ENOENT"`) ; `detail`, `hint`, `constraint`, `table`, `column` et `schema` donnent ce que dit PostgreSQL. Dans Express, `next(fail(...))` et un gestionnaire `(err: HttpError, req, res, next)` fonctionnent. Voir [errorFields.ts](examples/errorFields.ts) et [errorStatus.ts](examples/http/errorStatus.ts).

En Rust, un bloc `try` devient un bloc étiqueté (`'try_1: { ... }`) que l'erreur quitte avec `break`. Seules les fonctions et les méthodes dont les erreurs peuvent atteindre un `try` changent : elles renvoient `Result<T, RustTsError>`, et `?` transmet leurs erreurs. Les autres fonctions, et les programmes sans `try`, restent identiques. Hors d'un `try`, une erreur arrête le programme comme avant (un `panic!` pour `throw`, `error: ...` et le code 1 pour JSON, fichiers, fetch et pg).

Limites, signalées à la compilation : une erreur levée dans un callback de `sort`, d'un itérateur (`xs.values().map(...)`) ou d'une `Map` ne peut pas encore atteindre un `try` situé hors du callback. Même chose pour une fonction fléchée gardée dans un `let`, `async` ou à qui tu donnes un autre nom (`const h = g`), et pour un callback que ta fonction appelle plus tard ou reçoit en option (`f?: ...`). Un `try` à l'intérieur du callback fonctionne. Même limite pour les méthodes que Rust appelle lui-même : un opérateur (`implements Add`), `next()` d'un itérateur, `toString()`, `equals()`, `compareTo()`, et pour une méthode avec `ensures`. `break` et `continue` sont refusés dans un `try` avec `finally`, et `return` dans un bloc `finally`. Un JSON valide mais d'une autre forme que le type déclaré donne une `TypeError`, là où Node.js renvoie la valeur sans vérifier. Voir [config.ts](examples/cli/config.ts), comparé à Node.js dans `tests/errors.test.ts`.

### Option et Result

En plus de `try`, `unwrap`, `unwrapOr`, `expect` et des tests `isSome` / `isOk`, une `Option` et un `Result` proposent les méthodes de Rust, avec leur nom en camelCase :

| Type | Méthodes |
|------|----------|
| `Option<T>` | `map`, `andThen`, `filter`, `okOr`, `unwrapOrElse`, `unwrapOrDefault`, `or`, `orElse`, `isSomeAnd` |
| `Result<T, E>` | `map`, `mapErr`, `andThen`, `orElse`, `ok`, `err`, `unwrapOrElse`, `unwrapOrDefault`, `unwrapErr`, `expectErr`, `isOkAnd`, `isErrAnd` |

```ts
const name = setting("name");                      // Option<string>
console.log(name.map(text => text.length).unwrapOr(0));
console.log(Some(12).andThen(n => half(n)).unwrapOrDefault());

const broken = parsePort("eighty");                // Result<int, string>
console.log(broken.mapErr(error => error.length).unwrapErr());
console.log(broken.orElse(error => parsePort("80")).unwrap());
```

Comme en Rust, ces méthodes consomment la valeur. Si tu la réutilises ensuite, rust-ts la clone, comme pour `unwrap`. Pour une `Option` relue plus loin, `map` et `andThen` lisent la valeur avec `as_ref()` au lieu de la cloner. `isSomeAnd`, `isOkAnd` et `isErrAnd` passent toujours par `as_ref()`. Avec un littéral, `okOr("missing")` devient `ok_or_else(|| String::from("missing"))` : la chaîne n’est construite que si la valeur manque. Les fonctions fléchées suivent les règles des callbacks de tableaux : dans un bloc, seule la dernière ligne peut contenir un `return`.

#### Convertir les erreurs propagées

`.try()` exige en principe que l’erreur ait le type d’erreur de la fonction. Une classe d’erreur peut accepter un autre type si elle déclare `static from(e: Autre): MaClasse`. rust-ts génère alors `impl From<Autre> for MaClasse`, que `?` utilise comme en Rust.

```ts
class ConfigError {
  message: string;
  constructor(message: string) { this.message = message; }
  static from(reason: string): ConfigError {
    return new ConfigError("config: " + reason);
  }
}

function port(key: string): Result<int, ConfigError> {
  const text = setting(key).okOr("missing " + key).try(); // Result<string, string>
  const value = parsePort(text).try();                     // Result<int, string>
  return Ok(value);
}
```

Pour convertir une `Option` dans une fonction qui renvoie un `Result`, utilise `okOr(erreur).try()`. Dans l’autre sens, utilise `ok().try()`. Lance [optionResult.ts](examples/optionResult.ts) avec `rust-ts run examples/optionResult.ts`. Ces exemples ne tournent pas sous Node.js, qui ne connaît pas `Option` ni `Result`.

#### Gardes et motifs imbriqués

Dans `match`, un bras peut être une liste. Chaque élément est soit `when(test, bras)`, soit une fonction fléchée, et Rust les essaie dans l’ordre. `when` devient une garde Rust (`Some(n) if n > 100 => ...`). Le dernier élément de la liste n’a pas de `when`. À la place d’un bras, un objet filtre la valeur contenue dans `Some`, `Ok` ou `Err` : `Ok: { Some: ..., None: ... }` devient `Ok(Some(x))` et `Ok(None)`.

```ts
function describe(id: int): string {
  return match(lookup(id), {               // Result<Option<int>, string>
    Ok: {
      Some: [
        when(n => n > 100, n => "large: " + n), // Ok(Some(n)) if n > 100
        n => "small: " + n,                     // Ok(Some(n))
      ],
      None: () => "not found",                  // Ok(None)
    },
    Err: (e) => "error: " + e,
  });
}

function label(code: int, strict: boolean): string {
  return match(code, {
    404: [when(() => strict, () => "missing (strict)"), () => "missing"], // 404 if strict
    _: [when(c => c >= 500, c => "server error " + c), (c) => "other " + c],
  });
}
```

Le test et le bras de `when` reçoivent la même valeur et doivent lui donner le même nom. Le test peut aussi ignorer la valeur et lire une autre variable, comme `strict`. Les bras gardés ne comptent pas pour l’exhaustivité, comme en Rust. Il faut donc toujours un bras sans `when` pour chaque cas. rust-ts vérifie chaque niveau : le type de la valeur intérieure, les cas manquants (`case Ok(None) is missing`) et un `_` placé avant d’autres bras. Une chaîne à l’intérieur de `Some` peut être un bras littéral : `Some: { "admin": () => ..., _: (s) => ... }` devient une garde qui compare le texte. Lance [matchGuards.ts](examples/matchGuards.ts) avec `rust-ts run examples/matchGuards.ts`.

### Intervalles et alternatives

Pour un entier, une chaîne ou un booléen, `match` accepte aussi une liste de bras, essayés dans l’ordre :

```typescript
function score(n: int): int {
  return match(n, [
    range(-9, -1, x => -x),      // x @ -9..=-1 => -x
    range(1, 9, x => x),         // x @ 1..=9 => x
    oneOf([10, 20], x => x * 2), // x @ (10 | 20) => x * 2
    otherwise(() => 0),          // _ => 0
  ]);
}
```

- `range(premier, dernier, bras)` inclut ses deux bornes et ne s’applique qu’aux entiers, jusqu’à 128 bits. Les bornes et les valeurs de `oneOf` sont des littéraux.
- La fonction fléchée peut recevoir la valeur trouvée. En Rust, c’est une liaison `x @ motif`.
- `otherwise` est le dernier bras. Il est inutile si tous les cas sont couverts, par exemple `range(0, 255, ...)` pour un `u8`. Le compilateur refuse une liste incomplète, un bras inatteignable et une borne hors du type.
- Si deux intervalles se chevauchent, le premier l’emporte. Le Rust produit ne garde que la partie encore libre du second.

Lance [matchLists.ts](examples/matchLists.ts) avec `rust-ts run examples/matchLists.ts`. Sous Node.js, charge le prélude : `node --import tsx --import rust-ts/prelude/node.mjs`.

### Motifs sur les listes, les tuples et les objets (`like`)

`like(motif, bras)` décrit la forme attendue. La fonction fléchée nomme les parties avec une déstructuration ordinaire :

```typescript
function total(prices: int[]): int {
  return match(prices, [
    like([], () => 0),                                              // [] => 0
    like([_, rest], ([first, ...others]) => first + total(others)), // [first, ref others @ ..] => ...
  ]);
}

function place(point: Point): string {
  return match(point, [
    like({ x: 0, y: 0 }, () => "origin"),        // Point { x: 0, y: 0 } => ...
    like({ x: 0 }, ({ y }) => `on the y axis at ${y}`), // Point { x: 0, y } => ...
    otherwise(({ x, y }) => `at ${x}, ${y}`),
  ]);
}
```

- `_` accepte n’importe quelle valeur. `rest`, à la fin d’une liste, accepte tous les éléments suivants, même s’il n’y en a aucun. Un champ absent du motif est libre.
- Le compilateur vérifie que chaque valeur a un bras et refuse un bras inatteignable. `like([], ...)` et `like([_, rest], ...)` couvrent toutes les listes, donc `otherwise` est inutile.
- Pour tester plusieurs valeurs ensemble, écris `match([n % 3, n % 5], [...])`. Aucun tableau n’est alloué sur le tas.
- La valeur est lue sur place. Elle est copiée d’abord seulement si un bras la modifie pendant qu’il en lit une partie empruntée.
- Un `T[]` placé dans un autre motif est refusé, car Rust ne peut pas le lire à cet endroit : nomme-le, puis teste-le dans le bras. Un `FixedArray` est accepté.

Lance [likePatterns.ts](examples/likePatterns.ts) avec `rust-ts run examples/likePatterns.ts`.

Un motif peut aussi contenir :

| Dans le motif | Ce qu’il accepte | En Rust |
| --- | --- | --- |
| `{ kind: "click" }` | un membre d’une union, donné par son tag | `Event::Click { x, y }` |
| `Level.Error` | un membre d’un enum | `Level::Error` |
| `undefined` | une valeur facultative absente | `None` |
| `line: 1` | un champ facultatif présent et égal à 1 | `line: Some(1)` |
| `range(48, 57)` | un entier entre deux bornes incluses | `48..=57` |
| `oneOf(["yes", "no"])` | une des valeurs | `"yes" \| "no"` |

Sur une matrice, `like([[_, rest], rest], ([[x, ...tail]]) => x + tail.length)` lit le premier élément et la longueur du reste de la première ligne. Si la matrice ou sa première ligne est vide, la recherche continue. Les motifs de liste fonctionnent aussi dans les champs facultatifs. Le code Rust utilise des tranches empruntées dans des gardes `if let`.

Dans `like([_, rest, 9], ([first]) => first)`, le tableau doit contenir au moins deux valeurs et finir par 9. `rest` accepte aussi un intervalle vide. Seules les valeurs avant `rest` peuvent alors être déstructurées. Pour lire la fin, nomme le tableau entier dans le bras.

Avec `range`, `oneOf`, `otherwise` ou `like`, un test faux laisse la recherche continuer. Seuls les bras sans condition comptent pour la couverture. Par exemple, `otherwise(when(x => x < 0, x => -x))` peut précéder `otherwise(x => x)`.

Remplace le bras par `when(test, bras)` pour ajouter une condition :

```typescript
match(event, [
  like({ kind: "click" }, when(({ x, y }) => x === y, ({ x }) => `diagonal ${x}`)), // if x == y
  like({ kind: "click" }, ({ x, y }) => `click ${x},${y}`),
  like({ kind: "close" }, () => "bye"),
]);
```

Dans `like`, `range` et `oneOf`, tu peux utiliser une constante locale ou du module, déclarée avant le motif. Par exemple, `const ESCAPE = 27` permet d’écrire `like({ kind: "key", code: ESCAPE }, () => "escape")`. Le compilateur accepte les nombres, les chaînes, les booléens et leurs alias. Tu peux calculer une borne avec des entiers, par exemple `const DIGIT_END = DIGIT_START + 9`. Les opérateurs `+`, `-`, `*`, `%` et `/` sont acceptés si la division est exacte. Le compilateur reconnaît aussi `!` sur les booléens et `+` entre deux chaînes (jusqu’à 1 048 576 unités UTF-16). La compilation accepte aussi les constantes importées depuis un module local, y compris les alias et les réexportations. Par exemple, après `import { MIN as debut, MAX } from "./limites"`, tu peux écrire `range(debut, MAX, x => x)`. Les commandes qui analysent un fichier isolé sans résoudre ses imports ne peuvent pas évaluer ces motifs.

Sans tag, `like({ id: 0 }, () => "draft")` teste toutes les variantes. Avec `like({ kind: oneOf(["mail", "sms"]) }, ({ text }) => text)`, seules les variantes `mail` et `sms` doivent avoir un champ `text`. Chaque champ lu ou testé doit avoir le même type dans toutes les variantes retenues. Son ordre de déclaration peut varier. Voir [unionPatterns.ts](examples/unionPatterns.ts).

Le tag restreint l’union dans l’éditeur aussi : `({ x, y })` ne propose que les champs de `click`. Un bras avec `when` ne compte pas pour couvrir tous les cas.

Lance [unionPatterns.ts](examples/unionPatterns.ts) avec `rust-ts run examples/unionPatterns.ts`.

### Opérateurs

Les opérateurs `*`, `/` et `%` ont priorité sur `+` et `-`. Les parenthèses permettent de changer cet ordre. Dans `line.discount ?? 0`, le compilateur utilise `0` uniquement si le champ est absent. Les valeurs présentes comme `0`, `false` et `""` sont conservées. Une fonction à droite de `??` est appelée uniquement en cas d’absence.

```ts
interface Line {
  price: double;
  quantity: double;
  discount?: double;
}

function lineTotal(line: Line): double {
  return line.price * line.quantity * (1 - (line.discount ?? 0));
}
```

Les champs de type `number` correspondent à des entiers Rust `i32`. Pour une remise de 15 %, utilise `0.15` et des opérandes de type `double` comme dans [arithmetic.ts](examples/arithmetic.ts). Quand tu combines `??` avec `&&` ou `||`, ajoute des parenthèses comme en TypeScript.

### Entiers et dépassements

Les méthodes de [integers.ts](examples/integers.ts) utilisent la largeur du type déclaré. Exécute cet exemple avec `rust-ts run examples/integers.ts`. Ces méthodes sont propres à la compilation native. Node.js efface les annotations de largeur et ne peut pas distinguer un `u8` d’un `u128` à partir d’un `number`.

```ts
const high: u8 = 250;
const wrapped = high.wrappingAdd(10);            // 4
const capped = high.saturatingAdd(10);           // 255
const checked = high.checkedAdd(10);             // None
const [value, overflow] = high.overflowingAdd(10); // 4, true
```

Ces quatre familles suivent les règles de Rust en debug comme en release. Les variantes `checked` renvoient une `Option`, y compris pour une division par zéro. Les autres variantes de division et de reste échouent si le diviseur vaut zéro. Le prélude liste les opérations disponibles pour chaque famille. Le compilateur vérifie le signe, la largeur et le nombre d’arguments.

Les opérateurs `&`, `|`, `^`, `~`, `<<`, `>>` et `>>>` conservent la largeur de l’entier. La distance des décalages est réduite modulo cette largeur. Sur un entier signé, `>>` propage le signe et `>>>` insère des zéros en conservant le type de gauche. Pour détecter une distance excessive, utilise `checkedShl` ou `checkedShr`. Les rotations, comptages de bits et inversions s’écrivent par exemple `x.rotateLeft(8)`, `x.countOnes()`, `x.leadingZeros()`, `x.reverseBits()` et `x.swapBytes()`.

```ts
const word = u32.fromBeBytes([18, 52, 86, 120]);
const bytes = word.toLeBytes(); // FixedArray<u8, 4>
const original = u32.fromLeBytes(bytes);
const limit = u128.MAX;
```

Les suffixes `Le`, `Be` et `Ne` désignent respectivement le petit-boutisme, le grand-boutisme et l’ordre natif. Les constructeurs prennent un littéral de tableau ou un tableau fixe de la taille exacte. Pour `isize` et `usize`, Rust vérifie la taille sur la cible de compilation. Les constantes `MIN`, `MAX` et `BITS` sont disponibles sur chaque type entier.

### Entiers sans limite avec bigint

```ts
const limite = 2n ** 64n - 1n;
console.log(limite * limite);          // 340282366920938463426481119284349108225n
console.log(-17n / 5n, -17n % 5n);     // -3n -2n
console.log(limite.toString(16), Number(limite) / 2);
```

Un `bigint` devient un `BigInt` de la bibliothèque num-bigint. Le programme passe donc par Cargo : lance-le avec `rust-ts run`. Les calculs sont exacts, comme en JavaScript, mais chaque valeur est allouée. Si 64 bits suffisent, préfère `long` ou `u64`.

- Un `bigint` et un nombre ne se mélangent pas dans une opération : écris `BigInt(n)` ou `Number(grand)`.
- `**` s'applique à deux `bigint`. Pour des nombres, utilise `Math.pow`.
- `BigInt(texte)`, `BigInt.asIntN` et `BigInt.asUintN` suivent JavaScript. Un `DataView` lit et écrit des entiers de 64 bits avec `getBigInt64`, `getBigUint64`, `setBigInt64` et `setBigUint64`.
- `console.log(grand)` affiche `5n`, et un texte `${grand}` contient `5`. Une liste affichée entière montre ses valeurs sans le `n`.
- Un `try` attrape une division par zéro (`RangeError`) et `BigInt("abc")` (`SyntaxError`), avec les messages de Node.js. Hors d'un `try`, l'erreur arrête le programme. Voir [rangeErrors.ts](examples/rangeErrors.ts).

Voir [bigInts.ts](examples/bigInts.ts).

### Conversions numériques

Les entiers signés et non signés existent en 8, 16, 32, 64 et 128 bits. `usize` et `isize` prennent la largeur des pointeurs. Le type `int` reste un `i32` et `byte` un `u8`.

```ts
const value: u32 = 300;
const small = value as u8;           // 44
const checked = tryInto<u8>(value);  // Err, car 300 dépasse 255
const parsed = parseInt<u8>("ff", 16);
console.log(small, checked.isErr(), parsed.unwrap()); // 44 true 255
```

Dans rust-ts, `as` effectue une conversion numérique selon les règles de Rust. Réduire la largeur d’un entier peut supprimer les bits de poids fort. Pour vérifier la plage, utilise `tryInto<T>(valeur)` entre deux types entiers. Le résultat est un `Result<T, string>`.

Pour une variable entière, `-1` converti en `u8` donne `255`, et `256` donne `0`. Les deux conversions renvoient `Err` avec `tryInto<u8>`. Pour un flottant, `as u8` tronque vers zéro et limite le résultat à la plage 0–255. Ainsi `3.75` donne `3` et `300.5` donne `255`.

`parseInt(texte)` renvoie un `Result<int, string>`. La base par défaut est 10 et les bases de 2 à 36 sont acceptées. Les espaces aux extrémités sont ignorés. La chaîne entière doit être valide et tenir dans le type demandé. Ainsi, `parseInt("7x")` et `parseInt<u8>("256")` renvoient une erreur. Ce comportement diffère de celui de JavaScript.

#### Nombres lus dans un texte, comme en JavaScript

`Number`, `parseFloat`, `Number.parseFloat` et `Number.parseInt` suivent les règles de JavaScript et donnent un `double`, NaN quand le texte n'est pas un nombre, comme dans [quantities.ts](examples/quantities.ts) :

```ts
// ?page=2&limit=50 : une valeur absente, vide ou invalide prend la valeur par défaut.
function readPage(page: string | undefined, limit: string | undefined): Page {
  return {
    page: Number.parseInt(page ?? "") || 1,
    limit: Math.min(Number.parseInt(limit ?? "") || 20, 100),
  };
}

// "12.50 €" : parseFloat lit le nombre au début du texte, Number le texte entier.
function price(text: string): double {
  return parseFloat(text) || 0;
}

const port = Number(process.env.PORT) || 3000;
```

devient :

```rust
fn price(text: &str) -> f64 {
    match crate::rust_ts_parse_float(text) { value if value != 0.0 && !value.is_nan() => value, _ => 0.0 }
}

let port = match crate::rust_ts_env("PORT").as_deref().map_or(f64::NAN, |text| crate::rust_ts_number(text)) { value if value != 0.0 && !value.is_nan() => value, _ => 3000.0 };
```

- `Number(texte)` lit le texte entier, espaces autour mis à part : `""` et `" "` valent 0, `"0x1F"`, `"0o17"` et `"0b101"` sont lus dans leur base, `"1e3"`, `".5"` et `"Infinity"` sont acceptés, `"12px"` et `"1_000"` donnent NaN. `Number` d'un entier, d'un booléen (1 ou 0) ou d'une date (son temps) donne aussi un `double`, et `Number()` vaut 0.
- `parseFloat(texte)` lit le nombre décimal au début du texte (`"12px"` donne 12, `"1e"` donne 1). `Number.parseInt(texte, base)` lit l'entier au début du texte, dans une base de 2 à 36 ; sans base, `0x` choisit la base 16. Les grands nombres sont arrondis comme dans V8 : au double le plus proche en base 10 et dans les puissances de 2, par morceaux de 32 bits dans les autres bases.
- Un texte optionnel absent (`process.env.PORT`, `req.query.page`) donne NaN, comme `undefined` en JavaScript. NaN et 0 sont faux pour `||` : `Number(x) || 3000` donne la valeur par défaut. Pour un entier, écris `(Number(x) || 3000) as int`.
- Dans l'autre sens, `console.log(x)`, `${x}`, `String(x)`, `x.toString()` et `xs.join()` écrivent un `double` comme Node.js : `1e+21`, `1e-7`, `Infinity`. Le code généré appelle pour cela `rust_ts_double` (`rust_ts/double.rs`, sans dépendance). Restent affichés à la manière de Rust : un tableau entier (`console.log(xs)`), un `double` reçu par une fonction générique `<T>`, le type `float`, et les programmes `@noStd`.
- Le code d'appui est dans `rust_ts/number.rs`, sans dépendance. Le `parseInt` global garde son `Result` : `parseInt(texte) || 50` est refusé avec, comme indication, `Number.parseInt(texte) || 50`.
- Reste un écart d'affichage, qui ne change pas les valeurs : `console.log` et les gabarits écrivent un double comme Rust (`inf`, `-0`, `1000000000000000000000`), là où JavaScript écrit `Infinity`, `0` et `1e+21`.

Essaie `rust-ts run examples/quantities.ts`. `tests/numberParse.test.ts` compare l'exemple à Node.js, ainsi qu'environ 80 textes difficiles (bases, exposants, espaces Unicode, très grands nombres) lus par les quatre fonctions dans 11 bases.

### Math

```ts
// Le montant d'une ligne, arrondi au centime.
function amount(line: Line): double {
  return Math.round(line.price * line.quantity * 100) / 100;
}

// Le nombre de pages pour `total` lignes, `limit` par page.
function pages(total: int, limit: int): int {
  return Math.ceil(total / limit);
}

// Une taille de page entre 1 et 200.
function pageSize(requested: int): int {
  return Math.min(Math.max(requested, 1), 200);
}

const dearest = Math.max(...prices);
const rounded: int = Math.round(19.6);
```

Le compilateur génère :

```rust
// Le montant d'une ligne, arrondi au centime.
fn amount(line: &Line) -> f64 {
    crate::rust_ts_math_round(line.price * line.quantity * 100.0) / 100.0
}

// Le nombre de pages pour `total` lignes, `limit` par page.
fn pages(total: i32, limit: i32) -> i32 {
    (total as f64 / limit as f64).ceil() as i32
}

// Une taille de page entre 1 et 200.
fn page_size(requested: i32) -> i32 {
    requested.max(1).min(200)
}

let dearest = prices.iter().copied().fold(f64::NEG_INFINITY, f64::max);
let rounded: i32 = crate::rust_ts_math_round(19.6) as i32;
```

- `Math.floor`, `ceil`, `round` et `trunc` gardent le type de leur argument : un `double` donne un `double`, si bien que `Math.round(x * 100) / 100` reste exact. Le résultat devient un `int` là où un `int` est attendu : variable typée, paramètre, champ ou valeur de retour. C'est vrai aussi dans une somme : `const de: int = Math.floor(Math.random() * 6) + 1`.
- Un `int` et un `double` ne se mélangent pas : `total += n`, `total = n` ou `ajoute(n)` est refusé quand `total` est un `double` et `n` un `int`. Le message donne la conversion à écrire : `n as double`.
- Une division d'entiers dans un arrondi est une vraie division, comme en JavaScript : `Math.ceil(total / limit)` divise en `f64`, puis redonne un entier.
- `Math.round` arrondit les moitiés vers le haut, comme JavaScript (`-2.5` donne `-2`), alors que `f64::round` les éloigne de zéro.
- `Math.max(a, b, 0)` devient `a.max(b).max(0)`. Avec un tableau, `Math.max(...prices)` part de `-Infinity` pour les `double`, comme JavaScript. Un tableau d'`int` vide arrête le programme avec le message « Math.max of an empty array », car un entier ne peut pas valoir l'infini.
- Les valeurs d'un même appel doivent avoir le même type : `Math.max(n, d)` avec un `int` et un `double` est refusé, comme `n + d`.
- Sont aussi pris en charge : `abs`, `sign`, `sqrt`, `cbrt`, `pow`, `hypot`, `exp`, `log`, `log2`, `log10`, la trigonométrie (`sin`, `cos`, `atan2`…), et les constantes `Math.PI`, `Math.E`, `Math.SQRT2`, `Math.LN2`…
- `Math.random()` vient d'un petit générateur xorshift de `rust_ts/math.rs`, initialisé au démarrage, sans dépendance. Comme celui de Node.js, il ne convient pas à la cryptographie.

Essaie `rust-ts run examples/math.ts`. Le même programme tourne sous Node.js avec `node --import tsx examples/math.ts`. `examples/http/quotes.ts` calcule des totaux et des pages dans des routes Express ; `tests/math.test.ts` compare les deux exemples à Node.js.

### Dates

```ts
// Un jour en millisecondes : un double, comme les temps des dates.
const DAY_MS: double = 24 * 3600 * 1000;

// Le lendemain, à la même heure.
function nextDay(d: Date): Date {
  return new Date(d.getTime() + DAY_MS);
}

// Le texte d'un formulaire : undefined quand ce n'est pas une date.
function readDate(text: string): Date | undefined {
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) return undefined;
  return d;
}

// Le premier jour du mois suivant, à minuit, heure locale.
function startOfNextMonth(d: Date): Date {
  let first = new Date(d.getTime());
  first.setDate(1);
  first.setMonth(first.getMonth() + 1);
  first.setHours(0, 0, 0, 0);
  return first;
}
```

Rust généré :

```rust
// Un jour en millisecondes : un double, comme les temps des dates.
const DAY_MS: f64 = 24.0 * 3600.0 * 1000.0;

// Le lendemain, à la même heure.
fn next_day(d: crate::RustTsDate) -> crate::RustTsDate {
    crate::RustTsDate::from_time(d.get_time() + DAY_MS)
}

// Le texte d'un formulaire : undefined quand ce n'est pas une date.
fn read_date(text: &str) -> Option<crate::RustTsDate> {
    let d = crate::RustTsDate::parse(text);
    if d.get_time().is_nan() {
        return None;
    }
    Some(d)
}

// Le premier jour du mois suivant, à minuit, heure locale.
fn start_of_next_month(d: crate::RustTsDate) -> crate::RustTsDate {
    let mut first = crate::RustTsDate::from_time(d.get_time());
    first.set_date(1.0);
    first.set_month(&[f64::from(first.get_month() + 1)]);
    first.set_hours(&[0.0, 0.0, 0.0, 0.0]);
    first
}
```

- Une `Date` garde, comme en JavaScript, des millisecondes depuis 1970 dans un `double`, NaN pour une date invalide. `Date.now()`, `getTime()`, `Date.UTC(...)` et `Date.parse(...)` donnent des `double`. `getFullYear()`, `getMonth()`, `getDate()`, `getDay()`, `getHours()`... et leurs versions `getUTC...` donnent des `int` ; pour une date invalide, ils valent 0 (NaN dans Node.js). Teste donc une date avec `Number.isNaN(d.getTime())`.
- `new Date(texte)` lit les formats ISO de JavaScript, comme Node.js : une date seule est en UTC (`2026-12-26`), une date et une heure sans décalage sont en heure locale (`2026-12-26T10:00`, `2026-12-26 10:00:00`), avec `Z` ou `+01:00` sinon. Un jour trop grand déborde sur le mois suivant (`2026-02-30` donne le 2 mars). Les autres textes donnent une date invalide ; Node.js en devine certains, comme `Dec 25, 2026`.
- `new Date(2026, 11, 25, 18, 30)` et les setters (`setDate`, `setMonth`, `setHours(0, 0, 0, 0)`, `setUTC...`, `setTime`) suivent les règles de JavaScript : les valeurs qui débordent passent au mois ou à l'année suivante, une heure sautée au printemps se lit avec le décalage d'avant le changement, et une heure répétée en automne est la première.
- L'heure locale est celle de la machine, comme pour Node.js : le fuseau du système sous Windows ; ailleurs, la variable `TZ` (un fichier du dossier zoneinfo ou une règle POSIX), sinon `/etc/localtime`. Tout cela est écrit dans `rust_ts/date.rs`, sans dépendance. Sous Windows, les dates anciennes suivent les plus vieilles règles que connaît Windows, si bien qu'elles peuvent différer de Node.js d'une heure.
- `a < b` compare les temps de deux dates. `d.toISOString()` et `d.toUTCString()` donnent les textes de JavaScript. `console.log(d)` affiche le texte ISO, et `res.json` envoie les dates en texte ISO, ou `null` pour une date invalide, comme `JSON.stringify`.
- Une date est copiée en Rust, alors qu'en JavaScript c'est un objet partagé. Un setter n'est donc accepté que sur une variable locale déclarée avec `let`, et seulement si aucune copie n'en est faite avant lui ni dans une boucle qui l'appelle (afficher la date, la comparer ou écrire `new Date(d.getTime())` n'en font pas). Un setter sur un paramètre ou un champ est refusé.
- `24 * 3600 * 1000` à côté d'un `double` s'écrit en `double`. Un `int` reste un `int` : `d.getTime() + n` est refusé quand `n` est un `int` ; écris `(n as double)`, ou déclare la constante en `double`. `Number.isNaN`, `isNaN`, `Number.isFinite` et `isFinite` testent un `double`.
- Sont refusés avec un message : `${d}`, `"..." + d`, `String(d)` et `d.toString()`, dont le texte nomme le fuseau dans la langue du système (utilise `d.toISOString()` ou `d.toLocaleString("fr-FR")`), `===` entre deux dates (compare `getTime()`), et `JSON.parse` vers un champ `Date` (JSON donne un texte ; déclare un `string`, puis `new Date(texte)`). Pour les dates dans PostgreSQL, voir [Dates dans PostgreSQL](#dates-dans-postgresql).

Essaie `rust-ts run examples/dates.ts`. Le même programme tourne sous Node.js avec `node --import tsx examples/async/run.mjs examples/dates.ts`. L'application [http/agenda.ts](examples/http/agenda.ts) lit des dates dans la requête et les renvoie en JSON ; `tests/dates.test.ts` compare les deux exemples à Node.js et vérifie les fuseaux de Paris, Sydney et Kolkata.

#### Dates dans une langue

`toLocaleDateString`, `toLocaleTimeString` et `toLocaleString` écrivent le même texte que Node.js :

```ts
d.toLocaleDateString("fr-FR");                                               // 01/09/2026
d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }); // mardi 1 septembre
d.toLocaleString("en-US", { dateStyle: "short", timeStyle: "short" });       // 9/1/26, 3:30 PM
d.toLocaleString(user.language, { timeZone: user.zone });                    // connus à l'exécution
```

- Les langues sont `fr-FR`, `fr-CA`, `en-US`, `en-GB`, `en-CA` et `sv-SE` ; `fr`, `en` et `sv` seuls valent `fr-FR`, `en-US` et `sv-SE`. Une autre langue écrite dans l'appel est refusée à la compilation. Si elle n'est connue qu'à l'exécution, elle donne un `RangeError`, alors que Node.js l'accepte. Sans langue, l'appel est refusé, car Node.js prend alors celle de la machine.
- Les options s'écrivent dans l'appel : `weekday`, `year`, `month`, `day`, `hour`, `minute`, `second`, `hour12`, `hourCycle`, `dateStyle`, `timeStyle` (`short` ou `medium`) et `timeZone`. Seuls la langue et `timeZone` peuvent être des variables.
- Le compilateur lit l'ordre et les séparateurs dans l'`Intl` du Node.js qui l'exécute, et les écrit comme un modèle : `d.local_text(crate::RustTsLocale::FrFr, "dd/MM/y")`. Une autre version de Node.js peut donc donner un texte un peu différent.
- `timeZone` accepte les noms IANA (`"Africa/Kinshasa"`) et les décalages (`"+05:30"`). Le programme utilise alors la bibliothèque chrono-tz et passe par Cargo, sauf pour `"UTC"`. Un fuseau inconnu est un `RangeError` que `try` attrape, avec le message de Node.js.

Essaie `rust-ts run examples/dateTexts.ts`. `tests/dateLocales.test.ts` compare à Node.js toutes ces options dans les six langues.

#### Nombres dans une langue

`toFixed`, `toLocaleString` et `Intl.NumberFormat` écrivent le même texte que Node.js :

```ts
total.toFixed(2);                                                          // 1234.50
total.toLocaleString("fr-FR");                                             // 1 234,5
total.toLocaleString("en-US", { style: "currency", currency: "USD" });     // $1,234.50
const amount = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2 });
amount.format(total);                                                      // 1 234,50
```

- Les langues sont celles des dates, avec les mêmes règles.
- Les options s'écrivent dans l'appel : `style` (`decimal`, `percent`, `currency`), `currency`, `currencyDisplay` (`symbol`, `narrowSymbol`, `code`), `minimumIntegerDigits`, `minimumFractionDigits`, `maximumFractionDigits`, `useGrouping` et `signDisplay` (`auto`, `always`, `exceptZero`, `never`). Seules la langue et `currency` peuvent être des variables.
- Un code de devise invalide est un `RangeError` que `try` attrape. Si la devise n'est connue qu'à l'exécution, le programme contient la table des symboles, et `minimumFractionDigits` et `maximumFractionDigits` s'écrivent ensemble ou pas du tout.
- Comme en JavaScript, `toFixed` arrondit la valeur exacte du `double`, alors que `toLocaleString` arrondit son texte le plus court : pour `1.005`, `toFixed(2)` donne `1.00` et `toLocaleString` avec deux décimales donne `1.01` en anglais.
- `toPrecision`, `toExponential`, `formatToParts` et `notation: "compact"` sont refusés avec un message.

- `n.toString(16)` écrit un nombre dans une base de 2 à 36, comme `(0.1).toString(3)`. Une base hors limites est un `RangeError`.
- Dans `prices.reduce((sum, p) => sum + p, 0)`, le `0` prend le type que renvoie le callback : `0.0` pour des `double`. Voir [totals.ts](examples/totals.ts).

Essaie `rust-ts run examples/numberTexts.ts`. `tests/numberLocales.test.ts` compare à Node.js les options, toutes les devises et les arrondis.

### Expressions régulières

```ts
// Une constante de module : son static compile le motif.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isIsoDate(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(text);
}

// Espaces, tabulations et sauts de ligne deviennent une seule espace.
function normalize(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

// Un motif LIKE qui cherche le texte lui-même : \, % et _ sont échappés.
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, c => "\\" + c);
}

// "2026-12-26" → "26/12/2026".
function frenchDate(iso: string): string {
  return iso.replace(/(\d{4})-(\d{2})-(\d{2})/, "$3/$2/$1");
}

// Les lignes « clé = valeur », d'un texte Windows ou Unix.
function settings(text: string): string[] {
  let found: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(\w+)\s*=\s*(.*?)\s*$/);
    if (m) found.push(`${m[1]}=${m[2]}`);
  }
  return found;
}
```

Rust généré :

```rust
// /^\d{4}-\d{2}-\d{2}$/
static REGEX_1: LazyLock<crate::RustTsRegExp> = LazyLock::new(|| crate::RustTsRegExp::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$", false));
// /\s+/g
static REGEX_2: LazyLock<crate::RustTsRegExp> = LazyLock::new(|| crate::RustTsRegExp::new(r"[\s\x{FEFF}--\x{85}]+", true));
// /[\\%_]/g
static REGEX_3: LazyLock<crate::RustTsRegExp> = LazyLock::new(|| crate::RustTsRegExp::new(r"[\\%_]", true));
// /(\d{4})-(\d{2})-(\d{2})/
static REGEX_4: LazyLock<crate::RustTsRegExp> = LazyLock::new(|| crate::RustTsRegExp::new(r"([0-9]{4})-([0-9]{2})-([0-9]{2})", false));
// /\r?\n/
static REGEX_5: LazyLock<crate::RustTsRegExp> = LazyLock::new(|| crate::RustTsRegExp::new(r"\r?\n", false));
// /^\s*(\w+)\s*=\s*(.*?)\s*$/
static REGEX_6: LazyLock<crate::RustTsRegExp> = LazyLock::new(|| crate::RustTsRegExp::new(r"^[\s\x{FEFF}--\x{85}]*([0-9A-Za-z_]+)[\s\x{FEFF}--\x{85}]*=[\s\x{FEFF}--\x{85}]*([^\n\r\x{2028}\x{2029}]*?)[\s\x{FEFF}--\x{85}]*$", false));

// Une constante de module : son static compile le motif.
static UUID_STATIC: LazyLock<crate::RustTsRegExp> = LazyLock::new(|| crate::RustTsRegExp::new(r"(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", false));

fn is_iso_date(text: &str) -> bool {
    REGEX_1.test(text)
}

// Espaces, tabulations et sauts de ligne deviennent une seule espace.
fn normalize(text: &str) -> String {
    REGEX_2.replace(&text.trim(), " ")
}

// Un motif LIKE qui cherche le texte lui-même : \, % et _ sont échappés.
fn escape_like(text: &str) -> String {
    REGEX_3.replace_with(text, |groups| {
        let c = groups.get(0);
        format!("\\{c}")
    })
}

// "2026-12-26" → "26/12/2026".
fn french_date(iso: &str) -> String {
    REGEX_4.replace(iso, "$3/$2/$1")
}

// Les lignes « clé = valeur », d'un texte Windows ou Unix.
fn settings(text: &str) -> Vec<String> {
    let mut found: Vec<String> = vec![];
    for line in REGEX_5.split(text).iter().map(String::as_str) {
        let m = REGEX_6.matches(line);
        if let Some(m) = &m {
            found.push(format!("{}={}", m[1], m[2]));
        }
    }
    found
}
```

- Un littéral `/.../` est traduit à la compilation pour la crate [regex](https://docs.rs/regex), et vérifié : un motif invalide est une erreur de compilation. Il devient un `static` compilé la première fois que le programme s'en sert ; les littéraux écrits de la même façon dans un module partagent le même. La dépendance `regex = "1"` n'est ajoutée au `Cargo.toml` que si le programme utilise une expression régulière, et le code d'appui est dans `rust_ts/regex.rs`.
- Une valeur `RegExp` (constante, variable, paramètre, champ d'interface, tableau) est un `crate::RustTsRegExp`, une poignée sur le motif compilé : la copier ne recompile rien. Une constante de module ou une variable partagée par les routes Express compile son motif dans son propre `static`.
- Sont pris en charge : `re.test(s)`, `re.exec(s)`, `s.match(re)`, `s.replace(re, texte)`, `s.replace(re, (m, g1, g2) => ...)`, `s.replaceAll(re, ...)` (le drapeau `g` est requis, comme en JavaScript), `s.split(re)` et `s.search(re)`, qui donne un index en unités UTF-16 comme les autres index de chaînes.
- `match` et `exec` donnent un `string[] | undefined`, soit un `Option<Vec<String>>` : sans `g`, la correspondance puis ses groupes ; avec `g`, toutes les correspondances. Un groupe qui n'a pas participé vaut `""` (`undefined` en JavaScript), dans le tableau comme dans le callback de `replace`. Le texte de remplacement comprend `$&`, `$1`, `$<nom>`, `` $` ``, `$'` et `$$`. Les correspondances vides sont trouvées comme en JavaScript (`"aaa".match(/a*/g)` donne `["aaa", ""]`), et `split` place les groupes du séparateur entre les morceaux (`"x1y".split(/(\d)/)` donne `["x", "1", "y"]`).
- Les motifs reconnaissent les mêmes textes qu'en JavaScript : `\d`, `\w` et `\b` sont ASCII, `\s` couvre les espaces de JavaScript, `.` s'arrête aux quatre fins de ligne de JavaScript (sauf avec le drapeau `s`), et les drapeaux `i`, `m`, `s`, `u` et `g` sont acceptés. Trois écarts restent : avec `m`, `\r\n` compte pour un seul saut de ligne (JavaScript voit aussi une position de ligne entre `\r` et `\n`, et coupe aux séparateurs U+2028 et U+2029) ; avec `i` sans `u`, la casse suit Unicode, si bien que `ſ` et le signe kelvin correspondent à `s` et `k` ; sans `u`, JavaScript compare des unités UTF-16, alors que Rust compare des caractères entiers (`.` prend un emoji entier).
- La crate regex garantit un temps linéaire et n'a pas de retour arrière. Sont donc refusés avec un message : les assertions `(?=...)`, `(?!...)`, `(?<=...)` et `(?<!...)`, les références arrière `\1` et `\k<nom>`, les drapeaux `y`, `d` et `v`, les modificateurs `(?i:...)` et les échappements octaux. Sont refusés aussi `test` et `exec` avec le drapeau `g`, qui dépendent de `lastIndex`, l'état de l'objet en JavaScript, ainsi que `matchAll`, la limite de `split`, et un callback de `replace` qui demande la position ou le texte entier. `new RegExp(texte)` est décrit plus bas.
- Le code produit est aussi rapide que la crate regex utilisée à la main : `test`, `replace` et `split` font les mêmes recherches.

Essaie `rust-ts run examples/regex.ts`. Le même programme tourne sous Node.js avec `node --import tsx examples/async/run.mjs examples/regex.ts`. L'application [http/articles.ts](examples/http/articles.ts) vérifie les identifiants des routes et nettoie la recherche ; `tests/regex.test.ts` compare les deux exemples à Node.js, ainsi qu'un programme qui applique une soixantaine de motifs à des textes difficiles (CRLF, espaces insécables, BOM, accents, emoji).

#### Motifs construits : `new RegExp`

`new RegExp(motif, drapeaux)` construit un motif à partir d'un texte, comme dans [patterns.ts](examples/patterns.ts) :

```ts
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// Des textes connus : le motif est compilé une seule fois.
const USER_PATH = new RegExp(`^/users/(${UUID})(/|$)`, "i");

// Un terme de recherche se cherche lui-même : ses caractères spéciaux sont échappés.
function search(names: string[], term: string): string[] {
  const re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  return names.filter(name => re.test(name));
}

// Un motif saisi : une erreur de syntaxe se rattrape.
function tryPattern(pattern: string): string {
  try {
    return "x1y".replace(new RegExp(pattern), "#");
  } catch (e) {
    return `${e}`;
  }
}
```

devient :

```rust
#[allow(dead_code)]
const UUID: &str = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
// Des textes connus : le motif est compilé une seule fois.
static USER_PATH_STATIC: LazyLock<crate::RustTsRegExp> = LazyLock::new(|| {
    crate::RustTsRegExp::new(r"(?i)^/users/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(/|$)", false)
});

// Un terme de recherche se cherche lui-même : ses caractères spéciaux sont échappés.
fn search(names: &Vec<String>, term: &str) -> Vec<String> {
    let re = crate::RustTsRegExp::parse(&REGEX_1.replace(term, "\\$&"), "i").unwrap_or_else(|error| error.uncaught());
    names.iter().filter(|&name| {
        let name = name.as_str();
        re.test(name)
    }).cloned().collect::<Vec<_>>()
}

// Un motif saisi : une erreur de syntaxe se rattrape.
fn try_pattern(pattern: &str) -> String {
    let e = 'try_1: {
        return match crate::RustTsRegExp::parse(pattern, "") {
            Ok(value) => value,
            Err(error) => break 'try_1 error,
        }.replace("x1y", "#");
    };
    return format!("{e}");
}
```

- Quand le motif et les drapeaux sont connus à la compilation (des littéraux, un gabarit, une concaténation avec `+`, des constantes de module de type texte), `new RegExp` est traité comme un littéral `/.../` : le motif est traduit et vérifié à la compilation, puis compilé une seule fois dans un `static`.
- Sinon le motif est traduit au moment de l'exécution par le même traducteur, écrit en Rust dans `rust_ts/regex.rs`. Les motifs déjà construits sont gardés dans un cache (par fil d'exécution, 256 au plus) : une boucle qui construit toujours les mêmes motifs ne les recompile pas.
- Un motif invalide lève une `SyntaxError` avec le message de V8, par exemple `SyntaxError: Invalid regular expression: /(/: Unterminated group`. Elle se rattrape avec `try`/`catch` ; sans `try`, le programme s'arrête comme sur une exception non rattrapée. Les constructions refusées pour un littéral (assertions, références arrière, drapeaux `y`, `d` et `v`) lèvent aussi une `SyntaxError`, dont le message dit que rust-ts ne les prend pas en charge.
- Le motif et les drapeaux doivent être des textes ; `new RegExp(re)` à partir d'une autre `RegExp` n'est pas encore pris en charge.

`tests/regexNew.test.ts` compare l'exemple à Node.js, ainsi qu'un programme qui construit à l'exécution les motifs du test des littéraux et une vingtaine de motifs invalides, dont les messages doivent être ceux de V8.

### Variables d'environnement et dotenv

Un programme lit son environnement avec `process.env`, et un fichier `.env` avec [dotenv](https://www.npmjs.com/package/dotenv), comme dans [env/settings.ts](examples/env/settings.ts) :

```ts
import dotenv from "dotenv";

// Chaque variable est un string | undefined : || donne une valeur par défaut quand elle est absente ou vide.
function readSettings(): Settings {
  return {
    host: process.env.HOST || "localhost",
    mode: process.env.NODE_ENV ?? "production",
    debug: process.env.DEBUG === "1",
  };
}

// Une variable nommée à l'exécution.
function describe(name: string): string {
  const value = process.env[name];
  if (value === undefined) return `${name} is not set`;
  return `${name} = ${value}`;
}

export function main(): void {
  // Les variables du fichier que l'environnement ne définit pas encore.
  dotenv.config({ path: "examples/env/settings.env" });
  console.log(readSettings().host);
  // Le programme peut définir une variable : les fonctions la lisent ensuite.
  process.env.NODE_ENV = "test";
}
```

devient :

```rust
// Chaque variable est un string | undefined : || donne une valeur par défaut quand elle est absente ou vide.
fn read_settings() -> Settings {
    Settings { host: match crate::rust_ts_env("HOST") { Some(value) if !value.is_empty() => value, _ => String::from("localhost") }, mode: match crate::rust_ts_env("NODE_ENV") { Some(value) => value, None => String::from("production") }, debug: crate::rust_ts_env("DEBUG").as_deref() == Some("1") }
}

// Une variable nommée à l'exécution.
fn describe(name: &str) -> String {
    let Some(value) = crate::rust_ts_env(name) else {
        return format!("{name} is not set");
    };
    format!("{name} = {value}")
}

pub fn main() {
    // Les variables du fichier que l'environnement ne définit pas encore.
    crate::rust_ts_dotenv("examples/env/settings.env", false);
    println!("{}", read_settings().host);
    // Le programme peut définir une variable : les fonctions la lisent ensuite.
    crate::rust_ts_set_env("NODE_ENV", String::from("test"));
}
```

- `process.env.NOM` et `process.env[nom]` sont des `string | undefined`, soit des `Option<String>` : `|| "défaut"`, `?? "défaut"`, `=== "1"`, `if (!process.env.X)` et `if (x === undefined) return` s'écrivent comme en TypeScript. `process.env.NOM = texte` définit une variable pour la suite du programme, dans tous les fils d'exécution. Sous Windows, les noms ignorent la casse, comme avec Node.js.
- Le code d'appui est dans `rust_ts/env.rs`, sans dépendance. Il garde les variables définies par le programme ou par dotenv au-dessus de l'environnement du processus, qu'il ne modifie pas.
- `dotenv.config()` lit `.env` dans le dossier courant, `dotenv.config({ path })` un autre fichier ; `import { config } from "dotenv"` marche aussi. Une variable déjà définie (par l'environnement ou par le programme) est gardée, sauf avec `override: true`, et un fichier absent n'ajoute rien. `import "dotenv/config"` charge `.env` au démarrage, avant que les modules importés créent leurs constantes.
- Le fichier est lu avec les règles du paquet dotenv 16, reproduites pas à pas depuis son expression régulière : `CLÉ=valeur`, `export CLÉ=valeur`, `CLÉ: valeur`, les commentaires après `#`, les valeurs entre `'`, `"` ou `` ` `` (sur plusieurs lignes, avec `\n` et `\r` développés entre `"`), les fins de ligne Windows, sans développer `${VAR}`. Les options `quiet: true`, `debug: false` et `encoding: "utf8"` sont acceptées.
- Sont refusés avec un message : `process.env` en entier (`Object.keys(process.env)`), une valeur qui n'est pas un texte (`process.env.PORT = 3000` : Node.js stockerait `"3000"`, et `"undefined"` pour `undefined`), le résultat de `dotenv.config()`, plusieurs chemins, `quiet: false` (rust-ts n'affiche pas le message de dotenv), `processEnv`, `dotenv.parse`.

Essaie `rust-ts run examples/env/settings.ts` depuis la racine du dépôt. Le même programme tourne sous Node.js avec `node --import tsx examples/async/run.mjs examples/env/settings.ts`. `tests/processEnv.test.ts` compare l'exemple à Node.js, ainsi que plus de 400 fichiers `.env` difficiles (guillemets non fermés, `export`, `:`, commentaires, CRLF, BOM, espaces insécables) lus par rust-ts et par le paquet dotenv.

### Dictionnaires : Record et Object.keys

Un objet rempli clé par clé s'écrit `Record<string, T>` (ou `{ [key: string]: T }`), comme dans [records.ts](examples/records.ts) :

```ts
// Les produits de chaque catégorie : un Record rempli clé par clé.
function byCategory(products: Product[]): Record<string, string[]> {
  let groups: Record<string, string[]> = {};
  for (const p of products) {
    let names = groups[p.category] ?? [];
    names.push(p.name);
    groups[p.category] = names;
  }
  return groups;
}

// Les erreurs d'un formulaire, par champ : un Record vide veut dire un formulaire valide.
function validate(p: Product, limits: Record<string, int>): Record<string, string> {
  let errors: Record<string, string> = {};
  if (p.name.length > (limits.name ?? 20)) errors.name = "tooLong";
  if (p.id <= 0) errors.id = "invalid";
  return errors;
}
```

devient :

```rust
// Les produits de chaque catégorie : un Record rempli clé par clé.
fn by_category(products: &Vec<Product>) -> crate::RustTsRecord<Vec<String>> {
    let mut groups: crate::RustTsRecord<Vec<String>> = crate::RustTsRecord::new();
    for p in products.iter() {
        let mut names = match groups.get(&p.category).cloned() { Some(value) => value, None => vec![] };
        names.push(p.name.clone());
        groups.set(p.category.clone(), names);
    }
    groups
}

// Les erreurs d'un formulaire, par champ : un Record vide veut dire un formulaire valide.
fn validate(p: &Product, limits: &crate::RustTsRecord<i32>) -> crate::RustTsRecord<String> {
    let mut errors: crate::RustTsRecord<String> = crate::RustTsRecord::new();
    if (p.name.encode_utf16().count() as i32) > limits.get("name").copied().unwrap_or(20) {
        errors.set(String::from("name"), String::from("tooLong"));
    }
    if p.id <= 0 {
        errors.set(String::from("id"), String::from("invalid"));
    }
    errors
}
```

- `r[clé]` et `r.clé` donnent un `T | undefined`, comme JavaScript les lit : `?? défaut`, `|| défaut`, `if (r[k])` et `r[k] === undefined` s'écrivent comme en TypeScript. `r[clé] = valeur` ajoute ou remplace une clé, `clé in r` la teste, `delete r[clé]` l'enlève. Un Record modifié se déclare avec `let`, comme un tableau.
- La valeur d'une clé se modifie sur place ([grouping.ts](examples/grouping.ts)) : `r[clé].push(x)`, `r[clé].nom = "a"`, `r[clé] += 1`. Si la clé n'existe pas, le programme s'arrête avec un message ; JavaScript lance une `TypeError`, ou donne `NaN` pour `+=`. `(r[clé] ??= []).push(x)` crée d'abord la valeur absente, avec une seule recherche en Rust : `r.or_insert(clé, vec![]).push(x)`. Cette forme marche aussi avec un champ optionnel : `(article.tags ??= []).push(x)`.
- `i++` et `++i` donnent une valeur ([valueForms.ts](examples/valueForms.ts)) : `{ id: this.next++ }`, `sortie[j++] = source[i++]`, `while (--essais > 0)`. Si la variable est lue juste à côté (`f(i, i++)`), l'expression est refusée : écris-la sur sa propre ligne.
- `const ville = user && user.city` donne `user ? user.city : undefined` quand `user` est un objet optionnel. Les autres valeurs (`ok && "oui"`) restent refusées, car JavaScript pourrait donner `false`. `user["name"]` lit le champ `name`.
- `process.exit(2)` termine le programme tout de suite. `process.exitCode = 1` le laisse finir, puis donne ce code.
- `Object.groupBy(liste, x => clé)` donne un Record de listes, et `Map.groupBy(liste, x => clé)` une `Map`, dont les clés gardent leur type.
- `reduce` peut modifier son accumulateur : `liste.reduce((acc: Record<string, int>, x) => { acc[x] = (acc[x] ?? 0) + 1; return acc; }, {})`. On peut aussi écrire son type avant les parenthèses : `reduce<Record<string, int>>(...)`.
- Les clés sont parcourues dans l'ordre de JavaScript : les clés entières (`"0"`, `"2"`, `"10"`) d'abord, en ordre croissant, puis les autres dans leur ordre d'ajout. `"01"`, `"-1"` et `"1.5"` ne sont pas des clés entières.
- `Object.keys(r)`, `Object.values(r)` et `Object.entries(r)` donnent des tableaux ; `Object.keys(r).length` ne construit pas de tableau (`r.len()`). Un Record se lit avec `JSON.parse` et s'écrit avec `res.json` ou `JSON.stringify`, ses clés dans l'ordre de JavaScript. Le code d'appui est dans `rust_ts/record.rs`.
- Sur une interface, `Object.keys(u)` donne les noms des champs présents (un champ optionnel absent n'en fait pas partie), et `Object.values` / `Object.entries` demandent des champs d'un même type. `"champ" in u` teste un champ optionnel, `delete u.champ` le vide, et `Object.assign(u, { a, b })` copie les champs donnés. Écart connu : les champs d'une interface suivent leur ordre de déclaration, alors qu'en JavaScript un champ ajouté plus tard (par `Object.assign`, ou dans l'ordre d'un JSON lu) vient à la fin ; un champ `undefined` écrit explicitement compte pour JavaScript dans `in` et `Object.keys`, pas pour rust-ts.
- Sont refusés avec un message : des clés qui ne sont pas des textes (`Record<int, T>`, `r[1]` : écris `` r[`${n}`] ``), le résultat de `Object.assign`, `Object.assign({}, ...)` (écris `{ ...a, ...b }`), les autres fonctions d'`Object` (`freeze`...).

Essaie `rust-ts run examples/records.ts`. `tests/records.test.ts` compare l'exemple à Node.js, ainsi que 3000 opérations au hasard (ajouts, suppressions, lectures) sur des clés difficiles (`"0"`, `"01"`, `"-1"`, `"4294967295"`, `""`).

### typeof, connu à la compilation

rust-ts connaît le type de chaque valeur : le texte de `typeof x` s'en déduit dès la compilation, comme dans [typeof.ts](examples/typeof.ts). Seule une valeur optionnelle (`T | undefined`) se teste à l'exécution :

```ts
// Seule la branche des nombres peut s'exécuter : l'autre disparaît.
function describe(value: double): string {
  if (typeof value === "number") {
    return `number ${value}`;
  }
  return "something else";
}

// Une valeur optionnelle : typeof dit si elle est là.
function noteOf(item: Item): string {
  const note = item.note;
  if (typeof note === "string") {
    return `note: ${note.toUpperCase()}`;
  } else if (typeof note === "undefined") {
    return "no note";
  }
  return "never";
}
```

devient :

```rust
// Seule la branche des nombres peut s'exécuter : l'autre disparaît.
fn describe(value: f64) -> String {
    format!("number {value}")
}

// Une valeur optionnelle : typeof dit si elle est là.
fn note_of(item: &Item) -> String {
    let note = item.note.clone();
    if let Some(note) = note.as_deref() {
        return format!("note: {}", note.to_uppercase());
    } else if note.is_none() {
        return String::from("no note");
    }
    String::from("never")
}
```

- `typeof` donne `"number"` pour `int`, `double` et `long`, `"string"`, `"boolean"`, `"function"` pour une fonction, `"object"` pour les interfaces, classes, unions, tableaux, `Map`, `Set`, `Record`, `Date`, `RegExp` et erreurs. Un enum numérique est un `"number"`, un enum de textes un `"string"`.
- `typeof x === "texte"` (ou `!==`, `==`, `!=`, `"texte" === typeof x`) devient `true` ou `false`, et un `if` ou un `?:` ne garde que la branche qui s'exécute. Le code d'une branche qui ne peut pas s'exécuter n'est pas compilé, comme TypeScript le voit (la valeur y est de type `never`) ; le code qui suit une branche qui quitte toujours la fonction (`return`, `throw`) disparaît aussi. Avec `&&`, `||` et `!`, ce qui reste de la condition est gardé (`typeof n === "number" && n > 0` devient `n > 0`).
- Sur une valeur optionnelle, `typeof x === "undefined"` devient `x.is_none()` et `typeof x === "string"` (le type de la valeur) `x.is_some()` : la valeur est alors rétrécie dans la branche, comme avec `x !== undefined`. `typeof x` seul donne `"undefined"` ou le texte du type de la valeur.
- Une variable lue seulement par `typeof` s'appelle `_nom` en Rust (le compilateur Rust ne la signale pas comme inutilisée), et un champ lu seulement par `typeof` reçoit `#[allow(dead_code)]`.
- Sont refusés avec un message : `typeof` d'un appel (`typeof f()` : range d'abord la valeur dans une constante), d'un paramètre de type générique, `typeof` comparé à autre chose qu'un texte littéral, et la comparaison des `typeof` de deux valeurs optionnelles.

Essaie `rust-ts run examples/typeof.ts`. `tests/typeof.test.ts` compare l'exemple à Node.js, ainsi que chaque texte de `typeof` sur des valeurs de tous les types, dans 160 conditions tirées au hasard.

### Chaînes Unicode

Dans [conversions.ts](examples/conversions.ts), `"é🌍!".length` vaut 4 unités UTF-16 et `"é🌍!".chars().length` vaut 3 valeurs scalaires Unicode.

- `split(séparateur, limite)` accepte un séparateur texte et une limite facultative. Il conserve les champs vides.
- `slice(début, fin)` utilise des indices UTF-16, accepte les indices négatifs et exclut la borne de fin. `"é🌍!".slice(1, -1)` renvoie `"🌍"`.
- `startsWith(texte)`, `endsWith(texte)` et `includes(texte)` deviennent `starts_with`, `ends_with` et `contains`. L’argument de position est accepté : `texte.startsWith("ca", 2)`.
- `charAt(i)` renvoie une unité UTF-16 ou une chaîne vide hors limites. Quand `charAt`, `slice` ou `split("")` isolent la moitié d’une paire de substituts, Rust la remplace par `�`. Utilise `chars()` pour conserver chaque valeur scalaire entière.

## Boucles et tableaux

Le compilateur accepte `while`, `for`, `for…of`, `break` et `continue`. Les opérateurs postfixés `i++` et `i--` s’utilisent comme instructions ou dans la mise à jour d’un `for`.

```ts
let values: int[] = [1, 2, 3];
for (let i = 0; i < values.length; i++) {
  values[i] *= 2;
}
for (const value of values) {
  console.log(value);
}
```

Les indices commencent à zéro. Un accès hors limites provoque une panique Rust. Pour modifier un élément, déclare le tableau avec `let`. Voir [loops.ts](examples/loops.ts).

Pour un parcours simple de zéro à `xs.length` par pas de un, le compilateur peut remplacer `xs[i]` par un élément de `iter().copied()` en lecture ou de `iter_mut()` en écriture. Il conserve le compteur lorsque le corps utilise aussi la valeur de `i`.

### Méthodes de tableaux

```ts
const values = [1, 2, 3, 4, 5, 6];
const factor = 3;
const scaled = values.filter(n => n % 2 === 0).map(n => n * factor);
console.log(scaled.join(", "));  // 6, 12, 18
console.log(values.includes(3)); // true
```

`filter` conserve les éléments qui satisfont une condition booléenne. `map` transforme chaque élément. Les deux méthodes acceptent une fonction fléchée en ligne avec au plus deux paramètres, la valeur et son indice. Tu peux utiliser une expression ou un bloc. Un `return` peut venir avant la fin du bloc : `xs.forEach(x => { if (!x) return; ... })` passe à l'élément suivant (voir [earlyReturns.ts](examples/earlyReturns.ts)). Tous les `return` d'une fonction fléchée donnent le même type. Dans un `try` de cette fonction, garde la valeur dans une variable et renvoie-la après. Voir [arrays.ts](examples/arrays.ts) pour un exemple avec des chaînes et un indice.

`includes(valeur, départ)` cherche une valeur primitive à partir d’un indice facultatif. Un indice négatif compte depuis la fin. `join()` assemble les chaînes, nombres ou booléens avec une virgule par défaut.

### Fonctions et itérateurs

Une fonction peut recevoir une autre fonction, la renvoyer ou la stocker dans une variable locale. Une fonction fléchée peut aussi utiliser une variable définie autour d’elle. C’est une *closure*.

```ts
function applyTwice(x: int, f: (n: int) => int): int {
  return f(f(x));
}

const factor = 2;
const scale = (n: int) => n * factor;
console.log(applyTwice(3, scale)); // 12
console.log([1, 2, 3].map(scale).join()); // 2,4,6
```

Le paramètre `f` devient `impl Fn(i32) -> i32`. Annote les paramètres d’une fonction fléchée stockée dans une variable si le contexte ne fournit pas leur type. Les méthodes de tableau acceptent aussi les fonctions nommées.

| Méthode | Comportement |
| --- | --- |
| `reduce((acc, x, i) => acc + x, 0)` | Accumule les valeurs. Sans valeur initiale, un tableau vide provoque une erreur à l’exécution. |
| `find(x => x > 3) ?? -1` | Renvoie le premier résultat sous forme d’`Option`. Le défaut s’applique si aucun élément ne convient. |
| `findIndex(x => x > 3)` | Renvoie le premier indice correspondant ou `-1`. |
| `some(test)`, `every(test)` | S’arrêtent dès que le résultat est connu. Sur un tableau vide, les résultats sont respectivement `false` et `true`. |
| `sort((a, b) => a - b)` | Trie sur place. Déclare le tableau avec `let`. Pour deux entiers du même type, les formes simples `a - b` et `b - a` utilisent `cmp` pour éviter un dépassement. Pour une classe avec `compareTo`, tu peux écrire `sort()`. |
| `sort()`, `toSorted()` | Sans fonction, trie les textes des éléments, comme JavaScript : `[10, 9, 1].sort()` donne `1, 10, 9`. Fonctionne pour les textes, les nombres, les booléens et les enums ; pour des objets, donne une fonction. Voir [defaultSort.ts](examples/defaultSort.ts). |
| `slice(1, -1)` | Exclut le premier et le dernier élément. Les bornes sont limitées à la taille du tableau. |
| `forEach((x, i) => { total += x * i; })` | Exécute une action pour chaque élément. |

Dans [iterators.ts](examples/iterators.ts), `values.slice(1, -1).map(scale)` emprunte une tranche du tableau. Une tranche stockée séparément garde sa propre copie. Le compilateur fusionne les chaînes simples de `map` et `filter` sur des valeurs copiables. Les blocs et les appels de fonctions conservent l’ordre d’évaluation par étape.

### Fonctions rangées dans un objet, une liste ou une Map

```ts
class Button {
  onClick: (times: int) => string;
  constructor(onClick: (times: int) => string) { this.onClick = onClick; }
}

const user = "Ada";
const button = new Button(times => `${user} a cliqué ${times} fois`);
console.log(button.onClick(2));
```

Le champ devient un `Box<dyn Fn(i32) -> String>` : une allocation au rangement, puis un appel indirect. Un paramètre seulement appelé reste un `impl Fn`.

- La fonction rangée possède ce qu'elle lit. rust-ts clone une variable seulement si le programme la relit ensuite.
- Si cette variable change après le rangement, rust-ts refuse : JavaScript montrerait la nouvelle valeur.
- Une fonction stockée peut modifier une variable locale de type `Copy`, une chaîne ou un tableau dynamique de chaînes ou de valeurs `Copy` si elle en a l’usage exclusif. Par exemple, après `let n: int = 0`, la fonction `() => { n++; return n; }` conserve son compteur entre les appels. Pour partager le compteur avec le reste du programme, utilise `Rc<RefCell<int>>`. La capture de `this` reste refusée. Pour renvoyer une copie indépendante du tableau modifié, écris `return xs.slice()`. Le retour direct `return xs` est refusé.
- Une fonction stockée peut aussi modifier un objet privé ou des tableaux dynamiques imbriqués si tous les champs et éléments sont possédés et compatibles. Dans ce cas, elle peut renvoyer une chaîne, une valeur `Copy` ou `void`. Pour y ranger un objet reçu en paramètre, donne une copie : `rows.push({ ...row })` ou `xs = v.slice()`. Sans copie, rust-ts refuse, car JavaScript partagerait l'objet. Le compilateur refuse aussi les structures récursives et les résultats complexes, même si le résultat est construit séparément.
- Un objet qui contient une fonction ne se copie pas : `slice` et `[...list]` sont refusés. Les boucles, `list.filter(...).map(...)` et `const f = byName.get("save")` empruntent.
- `find` et `findLast` peuvent emprunter un objet contenant une fonction. Avec `const rule = rules.find(r => r.check(text))`, vérifie `if (rule)` avant de lire ses champs. Garde le tableau dans une variable et termine les lectures de `rule` avant de le modifier.

Une fonction peut aussi renvoyer une fonction qui garde son propre état :

```ts
function compteur(n: int): () => int {
  return () => { n++; return n; };
}
const suivant = compteur(0);
console.log(suivant(), suivant()); // 1 2
```

Si une fonction renvoie un objet qu'elle a capturé (`const lire = () => base`), JavaScript donne l'objet lui-même. rust-ts en donne une copie : il refuse donc de modifier le résultat si le programme relit ensuite `base` ou rappelle `lire`. Écris `lire().slice()` pour une copie voulue. Voir [counters.ts](examples/counters.ts).

Une méthode peut stocker un paramètre facultatif après avoir vérifié sa présence. Dans `add(f?: () => int) { if (f) this.fs.push(f); }`, la liste reçoit la fonction sans copie. Le même principe s’applique à `if (f !== undefined)`. Le stockage doit être la dernière utilisation de `f`.


Voir [storedFunctions.ts](examples/storedFunctions.ts).

Un champ, une liste ou une `Map` peut stocker des fonctions asynchrones de type `(n: int) => Promise<int>`. Chaque appel avec `await` crée un nouveau futur Rust. Une fonction fléchée peut lire ses captures, mais elle ne peut pas les modifier. Voir [stored.ts](examples/async/stored.ts).

Tu peux aussi donner une fonction asynchrone à une fonction, à une méthode ou à un constructeur, et en renvoyer une :

```ts
class Bus {
  listeners: ((id: int) => Promise<void>)[] = [];
  on(listener: (id: int) => Promise<void>): void { this.listeners.push(listener); }
}

export async function main(): Promise<void> {
  let bus = new Bus();
  bus.on(async id => { console.log("commande", id); });
  await bus.listeners[0](7);
}
```

Un `try` autour de l'appel attrape ses erreurs. Écris `async x => await f(x)`, et non `x => f(x)`. Dans un serveur Express ou un programme avec des minuteries, la fonction passe d'un thread à l'autre : elle ne peut pas lire un `Rc`. Voir [callbacks.ts](examples/async/callbacks.ts).

Un objet peut aussi garder côte à côte une fonction normale et une fonction asynchrone, et servir après un `await` dans une route. Voir [steps.ts](examples/http/steps.ts).

### Fonctions fléchées en haut du fichier

Une fonction fléchée déclarée en haut du fichier peut être appelée depuis une autre fonction, exportée ou importée : elle devient une fonction Rust.

```ts
const two = (n: int): string => String(n).padStart(2, "0");
const load = async (id: int): Promise<string> => `user ${id}`;

function clock(hours: int, minutes: int): string {
  return two(hours) + ":" + two(minutes);
}
```

- Ses paramètres ont un type. Elle accepte aussi un paramètre facultatif, une valeur par défaut et `...rest`.
- Le type du résultat se déduit du corps. Écris-le pour une fonction `async` ou récursive.
- Une fonction fléchée que seul le programme principal appelle reste une closure, qui peut lire les variables autour d'elle.
- `String(x)` donne le même texte que `${x}`, et `xs.map(String)` convertit chaque élément.

Voir [arrowFunctions.ts](examples/arrowFunctions.ts) et `tests/topLevelArrows.test.ts`.

### Itérateurs paresseux

Les *iterator helpers* d’ES2025 (Node.js 22 et plus) donnent une seule chaîne d’itérateurs Rust, sans tableau entre les étapes. Le point de départ est `values()` d’un tableau, d’une `Map` ou d’un `Set`, ou bien `keys()` d’une `Map` ou d’un `Set`. Les étapes sont `map`, `filter`, `take`, `drop` et `flatMap`. La chaîne ne s’exécute qu’au dernier appel (`toArray`, `reduce`, `forEach`, `some`, `every` ou `find`) ou dans une boucle `for...of`.

```ts
const large = orders.values().filter(o => o.total >= 75).map(o => o.customer.toUpperCase()).take(2).toArray();
// → orders.iter().filter(|&o| o.total >= 75).map(|o| o.customer.to_uppercase()).take(2).collect()

for (const name of orders.values().filter(o => o.items.length === 0).map(o => o.customer)) {
  console.log("no items:", name);
}
```

La chaîne s’arrête dès que `take(2)` a ses deux éléments, comme en JavaScript. Les éléments ne sont copiés qu’à la fin, par `toArray` ou `find`. Avant cela, les fonctions fléchées les empruntent. Un indice (`map((o, rank) => ...)`) compte les éléments qui arrivent à cette étape. Un `take` négatif arrête le programme, comme le `RangeError` de JavaScript.

Les chaînes de tableaux qui se terminent par `reduce`, `find`, `findIndex`, `some`, `every`, `forEach`, `.length` ou une boucle `for...of` sont fusionnées de la même façon. C’est aussi le cas des chaînes de plusieurs `map` et `filter` sur des objets. Par exemple, `orders.filter(o => o.total > 50).length` devient `.filter(...).count()`, sans tableau intermédiaire. JavaScript exécute chaque étape sur tout le tableau avant la suivante. La fusion n’a donc lieu que si les fonctions de `map` et `filter` n’ont aucun effet visible : pas d’appel de fonction (sauf les méthodes de chaînes et de `Math` sans effet), pas d’écriture, pas d’indexation ni de division entière par un élément. Sinon, les étapes restent séparées.

Pour l’instant, un itérateur s’utilise là où il est construit : le stocker dans une variable ou le passer à une fonction est refusé. Modifier la collection pendant le parcours, ou modifier un objet obtenu par une chaîne, est aussi refusé. Lance [lazyIterators.ts](examples/lazyIterators.ts) avec `rust-ts run examples/lazyIterators.ts` ou `node --import tsx examples/lazyIterators.ts` : la sortie est la même.

## Objets et chaînes interpolées

```ts
interface User {
  name: string;
  age: int;
  nickname?: string;
}

const name = "Alice";
const user: User = { name, age: 25 };
console.log(`${user.name} a ${user.age} ans.`);
```

Le compilateur utilise l’interface attendue pour construire une structure Rust. Ce type peut venir d’une annotation, d’un paramètre, d’un champ ou du type de retour. Les champs abrégés comme `{ name }` sont acceptés. Un champ facultatif absent devient `None`, et sa valeur devient `Some(valeur)` lorsqu’il est fourni. Pour `{ ...autre }`, voir [Spread d’objet](#spread-dobjet). Voir [objects.ts](examples/objects.ts).

Les chaînes entre accents graves acceptent les retours à la ligne et les expressions entre `${...}`. Pour stocker une chaîne interpolée, le compilateur utilise `format!`. Dans `console.log`, il intègre directement le texte et les expressions à `println!`. Voir [templates.ts](examples/templates.ts).

### Spread d'objet

`{ ...autre, champ }` copie les champs d'une valeur dans un nouvel objet. Chaque champ prend la valeur de la dernière partie qui le donne, comme en JavaScript :

```ts
interface Supplier {
  id: int;
  name: string;
  city: string;
  note?: string;
}

function rename(supplier: Supplier, name: string): Supplier {
  // Les autres champs sont ceux de `supplier`.
  return { ...supplier, name };
}

function annotate(supplier: Supplier, note: string | undefined, urgent: boolean): Supplier {
  return {
    ...supplier,
    // Seulement quand une note est donnée.
    ...(note !== undefined && { note }),
    ...(urgent && { city: supplier.city.toUpperCase() }),
  };
}
```

Le compilateur génère :

```rust
fn rename(supplier: &Supplier, name: String) -> Supplier {
    // Les autres champs sont ceux de `supplier`.
    Supplier { id: supplier.id, city: supplier.city.clone(), note: supplier.note.clone(), name }
}

fn annotate(supplier: &Supplier, note: Option<String>, urgent: bool) -> Supplier {
    Supplier {
        id: supplier.id,
        name: supplier.name.clone(),
        // Seulement quand une note est donnée.
        note: if note.is_some() { note } else { supplier.note.clone() },
        city: if urgent { supplier.city.to_uppercase() } else { supplier.city.clone() },
    }
}
```

- Le type de l'objet vient d'une annotation, d'un paramètre, d'un champ ou du type de retour. Sans type attendu, `{ ...user }` et `{ ...user, id: 2 }` prennent le type de `user`.
- Une valeur que le code peut déplacer utilise la syntaxe de mise à jour de Rust : `User { name: String::from("x"), ..u }`. Une valeur empruntée ou lue plus loin est copiée champ par champ, en clonant seulement les champs gardés.
- La valeur peut avoir un autre type que l'objet. Chacun de ses champs doit alors exister dans le type attendu : Node.js garderait aussi les autres.
- Un champ facultatif absent de la valeur garde la valeur donnée avant : `{ note: "none", ...supplier }` devient `supplier.note.clone().or(Some(String::from("none")))`.
- `...(condition && { champ })`, `...(condition ? { a } : {})` et `...(condition ? { a } : { b })` deviennent des `if`. La condition est un booléen : écris `x !== undefined && { x }` pour une valeur facultative. Un champ qu'aucune partie précédente ne donne doit être facultatif.
- La valeur d'un appel (`{ ...await load(), id }`) est d'abord rangée dans une variable. Les champs donnés avant elle sont évalués avant elle, dans l'ordre du source.
- `res.json` accepte aussi les spreads. Sans condition, le compilateur liste les clés dans `json!` : `serde_json::json!({ "id": user.id, "name": user.name, "token": "t" })`. Avec des conditions, il insère les clés dans l'ordre. Une clé donnée deux fois garde sa première place, comme en JavaScript, et `x !== undefined && { x }` devient `if let Some(x) = &x`.
- Restent refusés : le spread d'une classe, d'une valeur facultative, d'un tableau dans un objet, d'une interface générique ou d'une union, ainsi qu'un objet avec spread sans type connu. Le reste d'objet est décrit juste après.

Essaie `rust-ts run examples/spread.ts`. Le même programme tourne sous Node.js avec `node --import tsx examples/spread.ts`. L'API [http/spread.ts](examples/http/spread.ts) envoie des spreads dans ses réponses JSON. `tests/objectSpread.test.ts` compare les deux exemples à Node.js.

### Reste d'objet

`const { password, ...safe } = user;` met les autres champs de l'interface dans une valeur à part :

```ts
interface User { id: int; name: string; password: string; email: string; }
interface Contact { id: int; email: string; }

const { password, ...safe } = user;         // safe : id, name, email
const { name, password: pw, ...contact } = user; // contact : un Contact
res.json(safe);                              // sans le mot de passe
```

Si ton programme déclare une interface avec exactement les champs restants (mêmes noms, types et champs facultatifs), le reste prend ce type. Tu peux donc le passer là où TypeScript attend `Contact`. Sinon, le compilateur déclare une struct nommée d'après la source et les champs retirés : `UserWithoutPassword`, `UserWithoutNameAndPassword`. Elle porte `#[allow(dead_code)]`, car ton programme peut ne lire qu'une partie de ses champs. Elle dérive `Serialize` quand le reste part dans `res.json`.

```rust
let User { ref password, .. } = user;
let safe = UserWithoutPassword { id: user.id, name: user.name.clone(), email: user.email.clone() };
```

Quand la valeur n'est plus utilisée ensuite (le résultat d'un appel, par exemple), le reste prend ses champs sans les copier. Le reste fonctionne aussi dans les paramètres (`function f({ id, ...rest }: Order)`), les boucles `for...of` et avec `let`. Le reste d'une classe, d'une interface générique, d'une interface à champ tag ou d'une interface récursive est refusé. Essaie `rust-ts run examples/restProperties.ts`. `tests/restProperties.test.ts` le compare à Node.js.

Pour un objet JSON dont les clés ne sont pas connues à la compilation, déstructure directement `JSON.parse(texte)` ou `req.body`. Tu peux aussi déclarer une variable intermédiaire de type `JsonValue`. Le reste conserve les clés inconnues et copie les valeurs imbriquées. Un alias retire la clé d’origine. Par exemple, cette route de [users.ts](examples/http/users.ts) retire `password` et `token` au premier niveau.

```ts
app.post("/public", (request, res) => {
  const { password, token: secret, ...profile } = request.body;
  res.json(profile);
});
```

Ce mode vise les objets JSON. Pour un tableau, le reste contient les indices sous forme de clés. Une clé extraite absente donne `null`. Les valeurs par défaut sur les clés dynamiques restent hors périmètre.

## Map et Set

```ts
let counts = new Map<string, int>();
counts.set(word, (counts.get(word) ?? 0) + 1);
let seen = new Set<string>();
seen.add(word);
console.log(counts.size, seen.has("a"));
```

`Map<K, V>` devient `HashMap<K, V>` et `Set<T>` devient `HashSet<T>`. Les méthodes prises en charge sont `get`, `set`, `has`, `delete`, `clear` et `size` (`add` pour un Set). Combine `get` avec `??` pour fournir une valeur de repli. Un compteur `m.set(k, (m.get(k) ?? 0) + 1)` est traduit en une seule recherche dans la table. Les clés peuvent être des entiers, des chaînes, des booléens, des caractères, des enums ou des classes qui respectent les règles d’égalité et de hachage ci-dessous. Une collection modifiée se déclare avec `let`. Voir [wordcount.ts](examples/wordcount.ts) et [duplicates.ts](examples/duplicates.ts).

## Imports natifs Rust

Les modules `rust:` nécessitent la compilation avec rust-ts et ne sont pas résolus par Node.js seul. Le compilateur reconnaît actuellement deux imports, [Duration](examples/duration.ts) et [Uuid](examples/uuid.ts). Les deux acceptent un alias avec `as`.

### Uuid

```typescript
import { Uuid } from "rust:uuid";

const id: Uuid = Uuid.newV4();
console.log(id.toString());
console.log(id.isNil()); // false
console.log(Uuid.nil().isNil()); // true
```

Lance `rust-ts run examples/uuid.ts` pour essayer les deux imports ensemble. Le compilateur ajoute automatiquement la crate `uuid` en version majeure 1 avec la fonctionnalité `v4`. `Uuid.newV4()` renvoie une valeur Rust typée. Appelle `toString()` pour obtenir la chaîne au format standard. `Uuid.nil()` construit un UUID dont tous les bits sont à zéro.

### Duration

Lance `rust-ts run examples/duration.ts` pour essayer les conversions.

```typescript
import { Duration } from "rust:std/time";

const timeout: Duration = Duration.fromSecs(30);
console.log(timeout.asMillis()); // 30000
console.log(Duration.fromMillis(1250).asSecsF64()); // 1.25
```

Le compilateur génère directement `std::time::Duration` sans dépendance Cargo. Les constructeurs `fromSecs`, `fromMillis`, `fromMicros` et `fromNanos` prennent un entier positif ou nul. Les littéraux invalides sont rejetés à la compilation. Une valeur dynamique hors des limites de `u64` arrête le programme à l’exécution.

Les méthodes `asSecs`, `asMillis`, `asMicros` et `asNanos` renvoient le nombre d’unités entières. Utilise `asSecsF64()` pour conserver la fraction de seconde et `isZero()` pour tester une durée nulle.

### Modules jumeaux écrits en Rust

Un module peut exister en deux versions : `stats.ts`, exécuté par Node.js, et `stats.rs`, écrit à la main en Rust, dans le même dossier. Le programme importe `./stats` comme d'habitude. rust-ts utilise alors `stats.rs` à la place de `stats.ts`.

```ts
// stats.ts : la version TypeScript, pour Node.js.
export function median(values: double[]): double { ... }
export function applyDiscount(orders: Order[], rate: double): void { ... }
export function label(customer: string): string { ... }
```

```rust
// stats.rs : la version Rust, écrite à la main.
use crate::models::Order;

pub fn median(mut values: Vec<f64>) -> f64 { ... }
pub fn apply_discount(orders: &mut Vec<Order>, rate: f64) { ... }
pub fn label(customer: &str) -> String { ... }
```

Rust généré pour les appels de `main.ts` :

```rust
apply_discount(&mut orders, 0.25);
println!("{}", label(&order.customer));
// totals est relu ensuite : median en reçoit une copie.
println!("median: {}", median(totals.clone()));
```

- Chaque fonction exportée de `stats.ts` doit avoir une `pub fn` (ou `pub(crate) fn`) du même nom en snake_case dans `stats.rs`, avec les mêmes types. Sinon, la compilation s'arrête sur la fonction TypeScript, avec la signature Rust en indice.
- Chaque argument est passé comme la signature Rust le demande. `&T`, `&str` ou `&[T]` le prête. `&mut T` le prête en écriture, et la variable doit être déclarée avec `let`. `T` le donne, et rust-ts en fait une copie si la valeur est relue ensuite. Les nombres et les booléens passent par valeur.
- Les types acceptés sont les nombres, les booléens, les chaînes, les tableaux, les valeurs optionnelles et les interfaces. Une interface est déclarée dans un autre module, importé par les deux versions. Le code Rust la lit par son chemin : `crate::models::Order` pour `models.ts`, ou `crate::Order` si elle est déclarée dans le fichier d'entrée. Une fonction Rust renvoie une valeur possédée, sans référence.
- rust-ts ne lit que les signatures de `stats.ts`. Le corps de ses fonctions peut donc utiliser ce que rust-ts ne compile pas encore, et les imports qui ne servent qu'à ces corps sont ignorés. Un module jumeau ne déclare que des fonctions.
- `stats.rs` est copié tel quel dans le programme, comme le module de `stats.ts`. Avec un dossier (`rust-ts build app/`), il est écrit à côté des autres modules. Un fichier `.rs` qui commence par `// Generated by rust-ts` est une sortie de rust-ts, pas un jumeau.
- Ne sont pas encore pris en charge : les fonctions async ou génériques, les paramètres optionnels, Map, Set et les classes à la frontière, les références dans un type (`Option<&str>`), et les crates utilisées par le code Rust.

Lance `rust-ts run examples/twin/main.ts` ou `node --import tsx examples/twin/main.ts` : la sortie est la même. Voir [stats.ts](examples/twin/stats.ts) et [stats.rs](examples/twin/stats.rs).

## Classes abstraites sans état

Une classe abstraite composée de méthodes publiques synchrones devient un trait Rust. Les méthodes abstraites restent obligatoires. Une méthode concrète donne son implémentation par défaut à chaque classe dérivée.

```ts
abstract class Score {
  abstract points(): int;

  twice(): int {
    return this.points() * 2;
  }
}

class Player extends Score {
  points(): int { return 5; }
}

const player = new Player();
console.log(player.twice()); // 10
```

Avec `extends`, une classe peut redéfinir une méthode avec `override`. Avec `implements`, elle doit fournir toutes les méthodes elle-même. La classe abstraite peut avoir des paramètres de type. Les champs et le constructeur appartiennent à la classe concrète. Si celle-ci déclare un constructeur, il commence par `super();`.

L’héritage à plusieurs niveaux, les appels à `super.methode()` et les méthodes ayant leurs propres paramètres de type restent hors périmètre. Voir [defaultMethods.ts](examples/defaultMethods.ts) pour les appels via le type de base.

## Implémentations génériques automatiques

Une fonction annotée `@blanket Print` fournit une méthode de `Print` à toutes les classes qui implémentent la contrainte de son premier argument. Dans cet exemple, chaque classe qui implémente `Show` obtient aussi `Print` dans le code Rust.

```ts
interface Show { show(): string; }
interface Print { print(): void; }

/** @blanket Print */
function print<T extends Show>(value: T): void {
  console.log(value.show());
}

class Status implements Show {
  show(): string { return "ready"; }
}

print(new Status());
```

Le compilateur génère une seule fois `impl<T: Show> Print for T`. Le premier argument devient le récepteur Rust (`&self` ou `&mut self`). Les autres arguments et le résultat doivent correspondre à la méthode de même nom. Pour un trait à plusieurs méthodes, annote une fonction par méthode obligatoire avec la même contrainte.

Sous Node.js, le commentaire ne modifie aucun prototype. Utilise `print(value)` pour exécuter le même fichier dans les deux environnements. Les appels `value.print()` qui reposent uniquement sur cette annotation et les contraintes déduites sont propres au compilateur rust-ts.

La cible est une interface du même fichier, et les fonctions sont synchrones, à arguments obligatoires. Les cycles et les implémentations qui se chevauchent sont refusés. Voir [blankets.ts](examples/blankets.ts).

Les interfaces peuvent être génériques, et un opérateur peut servir de contrainte :

```ts
/** @blanket Pairs */
function pair<T, S extends Source<T>>(source: S): T[] {   // impl<T, S: Source<T>> Pairs<T> for S
  return [source.get(), source.get()];
}

/** @blanket Bill */
function bill<T extends Priced & Add<Vat, T>>(price: T, vat: Vat): string {
  return price.add(vat).label();
}
```

Si le corps copie la valeur, rust-ts ajoute la contrainte `Clone` à l'implémentation. Voir [genericImpls.ts](examples/genericImpls.ts).

La contrainte peut nommer plusieurs interfaces : `T extends Show & Named`.

## Traits standards Rust

Le compilateur reconnaît ces méthodes publiques sur les classes.

| Méthode TypeScript | Trait Rust | Utilisation |
| --- | --- | --- |
| `toString(): string` | `Display` | Affichage, interpolation et `join` |
| `equals(other: Product): boolean` | `PartialEq`, `Eq` | Comparaisons et `includes` |
| `compareTo(other: Product): int` | `PartialOrd`, `Ord` | Comparaisons et `sort()` |
| `hashCode(): int` | `Hash` | Hachage personnalisé pour `Map` et `Set` |
| `static default(): Product` | `Default` | Fabrique personnalisée appelée par `Product.default()` |

Dans [standard.ts](examples/standard.ts), deux produits de même identifiant sont égaux, même si leur libellé change.

```ts
let stock = new Map<Product, int>();
stock.set(new Product(2, "Pen"), 12);
console.log(stock.get(new Product(2, "Blue pen")) ?? 0); // 12
```

**Cette égalité par valeur diffère de celle de Node.js**, qui compare les clés objets par identité. Le compilateur déduit le hachage des comparaisons directes de champs comme `this.id === other.id`, y compris en combinaison avec `&&`. Pour une égalité calculée, fournis `hashCode()`. Deux valeurs égales doivent toujours produire le même hachage.

Dans une Map parcourue, remplacer une valeur avec une clé équivalente conserve la clé initiale et sa position. Supprimer puis réinsérer la clé la place à la fin. Un Set conserve lui aussi le premier élément équivalent. Le compactage après suppression met à jour les positions sans recopier les clés restantes.

Pour les structures internes, le compilateur déduit `Debug`, `Clone` et `PartialEq` à partir des opérations qui les utilisent et propage ces besoins aux champs. Les structures exportées et les données des unions conservent les traits requis par leur interface. Une égalité personnalisée reste prioritaire.

`compareTo` doit définir un ordre total et renvoyer zéro exactement lorsque les valeurs sont égales. Sans `equals`, le compilateur utilise ce zéro pour définir l’égalité. Ces méthodes doivent laisser les objets inchangés. Le compilateur vérifie leurs signatures et les emprunts, mais ne prouve pas ces propriétés mathématiques.

Sans fabrique explicite, le Rust généré implémente aussi `Default` si le constructeur public peut être appelé sans argument. Il réutilise alors les initialisations de la classe et les valeurs par défaut du constructeur.

## Dérivations choisies avec `@derive`

rust-ts choisit déjà les traits dérivés dont ton programme a besoin. Pour en demander d'autres, écris-les dans un commentaire JSDoc, sur une interface de données, une classe, un enum ou une union :

```ts
/** @derive(Debug, Copy, Default, Eq, Hash, Ord) */
interface GridPoint {
  row: int;
  column: int;
}

let points = new Map<GridPoint, int>(); // GridPoint sert de clé
```

- Les traits acceptés sont `Clone`, `Copy`, `Debug`, `Default`, `PartialEq`, `Eq`, `Hash`, `PartialOrd` et `Ord`. Ceux dont ils dépendent sont ajoutés (`Ord` ajoute `Eq` et `PartialOrd`).
- Une dérivation impossible est refusée avant rustc : `Copy` avec un champ `string`, `Eq` avec un `double`, un nom inconnu ou répété.
- Les macros de trois crates s'importent par leur nom :

```ts
import { Serialize, Deserialize } from "rust:serde";
import { Error as ErrorDerive } from "rust:thiserror";
import { Parser } from "rust:clap";

/** @derive(Serialize, Deserialize) @serde(rename_all = "camelCase") */
export interface RecordData { item_count: int }

/** @derive(ErrorDerive) @error("invalid item {code}") */
export interface InvalidItem { code: int }

/** @derive(Parser) @command(name = "inventory") */
export interface CommandLine { count: int }
```

Voir [derives.ts](examples/derives.ts), [deriveMacros.ts](examples/deriveMacros.ts) et `tests/derives.test.ts`.

## Fonctions exécutées à la compilation (`@const`)

Une fonction marquée `@const` devient un `const fn` : rustc calcule les constantes de module qui l'appellent, et le programme démarre avec le résultat. Une table ou une taille calculée ne coûte rien à l'exécution.

```ts
/** @const */
function kilobytes(n: int): int {
  if (n < 0) throw new Error("a size cannot be negative");
  return n * 1024;
}

const BUFFER = kilobytes(64);
```

```rust
const BUFFER: i32 = kilobytes(64);

const fn kilobytes(n: i32) -> i32 {
    if n < 0 {
        panic!("{}", "a size cannot be negative");
    }
    n * 1024
}
```

- Un `throw` atteint pendant le calcul arrête la compilation : `const BUFFER = kilobytes(-1);` ne compile pas.
- Un `FixedArray` calculé devient un `static` sans `LazyLock` : `static CRC_STATIC: [u32; 256] = crc_table();`.
- La fonction manipule des nombres, des booléens, des enums, des `FixedArray` et des objets sans méthode dont les champs ont ces types. Elle peut recevoir une taille `N extends number`. De `Math`, elle accepte `max`, `min`, `abs`, `floor`, `ceil` et `trunc`, et `sign` et `pow` sur des entiers. Un enum se compare avec un membre : `c === Color.Red`. Elle peut utiliser `if`, `switch`, les ternaires, `while`, `for (let i = ...)`, les méthodes des entiers, les constantes connues à la compilation et les autres fonctions `@const`. Un texte, un tableau qui grandit, `for...of`, `console.log` ou une fonction sans `@const` sont refusés avec un message.
- La même fonction s'appelle aussi pendant l'exécution, et le programme tourne tel quel sous Node.js.
- Une constante qui appelle une fonction ordinaire reste calculée au démarrage.

Voir [compileTime.ts](examples/compileTime.ts), comparé à Node.js par `tests/constFunctions.test.ts`.

## Enums et switch

```ts
enum Light { Red, Yellow, Green }

function next(light: Light): Light {
  switch (light) {
    case Light.Red: return Light.Green;
    case Light.Green: return Light.Yellow;
    case Light.Yellow: return Light.Red;
  }
}
```

Un `enum` devient un `enum` Rust copiable et comparable, utilisable comme clé de `Map`. Comme en TypeScript, `console.log` affiche la valeur d'un enum numérique et le texte d'un enum de chaînes. Un `switch` devient un `match` : les `case` consécutifs partagent une branche, `default` devient `_`, et le `break` final disparaît. Un `case` qui continue dans le suivant (fallthrough) est refusé. Voir [enums.ts](examples/enums.ts).

## Unions discriminées

```ts
type Shape =
  | { kind: "circle"; radius: double }
  | { kind: "rect"; width: double; height: double };

function area(shape: Shape): double {
  switch (shape.kind) {
    case "circle": return 3.0 * shape.radius * shape.radius;
    case "rect": return shape.width * shape.height;
  }
}
```

Une union d'objets qui partagent un champ « tag » de type littéral (`kind`, `type`...) devient un `enum` Rust avec données : `Circle { radius: f64 }`. Un membre nommé (`type Shape = Circle | Rect`, avec `interface Circle { kind: "circle"; ... }`) devient `Circle(Circle)`. Le tag disparaît en Rust. Un `switch (s.kind)` devient un `match`, et `if (s.kind === "circle")` devient un `if let`. Dans la branche, `s` est restreint à sa variante : `s.radius` lit la liaison du motif, et seuls les champs lus sont liés. Une comparaison seule devient `matches!(...)`. Lire un champ sans restreindre d'abord la valeur est refusé avec une suggestion. Voir [unions.ts](examples/unions.ts).

Si une comparaison du tag ne laisse qu’une variante possible, le compilateur en reconnaît les champs dans la branche correspondante. Par exemple, après `if (s.kind !== "more") return -1;`, tu peux lire `s.count`. Rust utilise `let ... else` pour cette sortie anticipée. Dans `while (s.kind === "more")`, un `while let` vérifie le tag à chaque tour. Si tu remplaces `s`, fais-le après la dernière lecture du tour. Voir [unionGuards.ts](examples/unionGuards.ts).

Quand le test du tag vient en premier, `s.kind === "label" && s.text.length > 0` ne lit `text` que pour une variante `label`. Une sortie comme `if (s.kind !== "count" || s.n < 0) return -1;` laisse ensuite accès à `s.n`. Si la branche remplace directement `s` par une valeur dont le tag est connu, les lectures suivantes utilisent les champs de cette nouvelle valeur. Voir [unionUpdates.ts](examples/unionUpdates.ts).

## Fonctions, classes et interfaces génériques

```ts
function identity<T>(value: T): T {
  return value;
}

class Pair<A, B> {
  left: A;
  right: B;

  constructor(left: A, right: B) {
    this.left = left;
    this.right = right;
  }

  second(): B {
    return this.right;
  }
}

const pair = new Pair(identity<int>(7), identity("Ada"));
console.log(pair.left, pair.second().toUpperCase()); // 7 ADA
```

Tu peux préciser les types à l’appel ou laisser le compilateur les déduire. Ici, `pair` devient un `Pair<i32, String>`. La méthode `second()` copie le champ depuis un emprunt et reçoit la contrainte Rust `B: Clone`. Le constructeur reste utilisable sans cette contrainte.

Une contrainte comme `T extends Scored` devient `T: Scored`. Déclare `Scored` comme une interface de méthodes et ajoute `implements Scored` aux classes concernées. Rust génère le code pour chaque type concret utilisé. Voir [generics.ts](examples/generics.ts).

Une interface de champs peut déclarer plusieurs paramètres de type. Le compilateur vérifie chaque champ avec les types concrets de l’objet, y compris lors d’une réaffectation.

```typescript
interface Page<T> {
  items: T[];
  next?: string;
}

const page: Page<string> = { items: ["Ada", "Grace"] };
console.log(page.items[0], page.next ?? "fin");
```

Dans [genericInterfaces.ts](examples/genericInterfaces.ts), `Page<Entry<int, string>>` devient `Page<Entry<i32, String>>`. Chaque paramètre doit apparaître dans un champ. Le spread de ces objets reste à implémenter.

### Interfaces génériques de méthodes

Une interface qui contient uniquement des méthodes devient un trait Rust. Chaque paramètre de type doit apparaître dans une signature.

```typescript
interface Repository<T> {
  find(id: int): T;
  save(value: T): void;
}

interface User { name: string; }

function register(repo: Repository<User>, name: string): void {
  repo.save({ name });
  console.log(repo.find(0).name);
}
```

Dans [genericTraits.ts](examples/genericTraits.ts), `Users implements Repository<User>` fournit les deux méthodes. Le compilateur vérifie que `find` renvoie un `User` et que `save` en accepte un. Comme `save` modifie le dépôt, `register` emprunte celui-ci avec `&mut dyn Repository<User>`. Lance `rust-ts run examples/genericTraits.ts` pour afficher `Ada`.

Les classes génériques peuvent aussi implémenter ces interfaces. Une classe peut fournir une seule spécialisation par interface. Une contrainte comme `R extends Repository<User>` devient `R: Repository<User>` (voir [Types associés](#types-associés)). Les paramètres de type propres à une méthode d’interface restent hors périmètre.

### Méthodes génériques

Une méthode de classe peut déclarer ses propres paramètres de type. Le compilateur peut les déduire des arguments ou du type de retour attendu. Tu peux aussi les préciser à l’appel.

```typescript
class Lists {
  static first<T>(items: T[]): T {
    return items[0];
  }
}

const name = Lists.first<string>(["Ada", "Grace"]);
const score = Lists.first([42, 7]);
console.log(name, score);
```

Dans [genericMethods.ts](examples/genericMethods.ts), la méthode `withValue<V>` de `Label<K>` renvoie un `Entry<K, V>`. Les deux paramètres doivent avoir des noms distincts. Les méthodes asynchrones sont prises en charge. Les méthodes statiques génériques nécessitent une classe sans paramètre de type. Les types par défaut restent à implémenter.

### Contraintes multiples

Une fonction, une méthode, une classe ou une interface de champs peut exiger plusieurs interfaces de méthodes avec `&`.

```typescript
interface Named { name(): string; }
interface Scored { score(): int; }

interface Ranking<T extends Named & Scored> {
  winner: T;
}

function describe<T extends Named & Scored>(player: T): string {
  return `${player.name()}: ${player.score()}`;
}
```

Le compilateur génère `fn describe<T: Named + Scored>` et vérifie que la classe fournie déclare `implements Named, Scored`. Si deux interfaces exigent une méthode du même nom, la contrainte est refusée comme ambiguë. Lance [multipleBounds.ts](examples/multipleBounds.ts) avec `rust-ts run examples/multipleBounds.ts` pour obtenir `Ada: 42`.

### Types associés

Le tag JSDoc `@associatedType` transforme un paramètre d’une interface de méthodes en type associé Rust. Chaque classe qui implémente l’interface fixe ce type une seule fois.

```typescript
/** @associatedType Item */
interface Source<Item> {
  read(): Item;
}

class Counter implements Source<int> {
  private count: int = 0;

  read(): int {
    this.count += 1;
    return this.count;
  }
}

// S: Source<Item = i32> en Rust
function total<S extends Source<int>>(source: S, times: int): int {
  let sum = 0;
  for (let i = 0; i < times; i++) sum += source.read();
  return sum;
}

// T vient de l’implémentation de l’argument : int pour Counter.
function first<T, S extends Source<T>>(source: S): T {
  return source.read();
}
```

Le trait devient `trait Source { type Item; fn read(&mut self) -> Self::Item; }` et `Counter` déclare `type Item = i32;`. Une contrainte avec arguments garde la valeur générique, sans `Box` : `S extends Source<int>` devient `S: Source<Item = i32>`. Un paramètre ordinaire reste positionnel, par exemple `R: Repository<Book>`. Ces contraintes sont acceptées sur les fonctions, les méthodes et les classes. Une contrainte peut nommer un autre paramètre de la même liste, comme `S extends Source<T>`. Le compilateur déduit alors `T` de l’`implements` de la classe passée en argument. Une annotation de type `Source<string>` devient `Box<dyn Source<Item = String>>`.

Le compilateur refuse un argument dont l’implémentation ne correspond pas, par exemple `Repeat<String> implements Source<String>, not Source<i32>`. Il refuse aussi une contrainte sans arguments sur une interface générique. Lance [associatedTypes.ts](examples/associatedTypes.ts) et [associatedBounds.ts](examples/associatedBounds.ts) avec `rust-ts run`. Le second affiche la même sortie que sous Node.js.

### Valeurs prêtées (`@lends`)

Avec `@associatedType` seul, `next()` renvoie une copie de chaque ligne. Ajoute `@lends Item` pour prêter la valeur : le type associé devient générique (`type Item<'a>`, un GAT en Rust) et la méthode renvoie une référence vers les données de l’objet.

```typescript
/**
 * @associatedType Item
 * @lends Item
 */
interface Reader<Item> {
  next(): Item | undefined;
}

class Rows implements Reader<string[]> {
  private rows: string[][];
  private position: int = 0;

  constructor(rows: string[][]) {
    this.rows = rows;
  }

  next(): string[] | undefined {
    if (this.position >= this.rows.length) return undefined;
    this.position += 1;
    return this.rows[this.position - 1];
  }
}

function widest<R extends Reader<string[]>>(reader: R): int {
  let best = 0;
  let row = reader.next();
  while (row !== undefined) {
    best = Math.max(best, row.length);
    row = reader.next();
  }
  return best;
}
```

`Rows` déclare `type Item<'a> = &'a Vec<String>;` et la boucle devient `while let Some(row) = reader.next()`, sans aucune copie. Si une classe renvoie une fenêtre avec `subarray`, le type prêté est une tranche (`&'a [T]`).

Une valeur prêtée reste valable jusqu’au prochain appel sur l’objet. Si tu la ranges ailleurs, par exemple avec `kept.push(row)`, elle est copiée à cet endroit. Si tu la relis après l’appel suivant, le compilateur refuse : ``` `a` is lent by `s`, which is used again before the last read of `a` ```. Il refuse aussi :

- une méthode qui renvoie une valeur qu’elle vient de créer, car elle n’a rien à prêter ;
- l’interface comme type d’une valeur : écris une contrainte, `R extends Reader<string[]>` ;
- `ensures` sur une méthode qui prête sa valeur.

Lance [lending.ts](examples/lending.ts) avec `rust-ts run examples/lending.ts`. Il affiche la même sortie que sous Node.js.

### Méthodes génériques et conteneurs au choix (`Kind`, `Apply`)

Une interface accepte des méthodes génériques, par exemple `wrap<T>(value: T): T[]`. Chaque classe qui l’implémente déclare les mêmes paramètres de type, sous le nom de son choix.

Une interface peut aussi laisser chaque classe choisir son conteneur : une liste, une valeur facultative, une boîte. Le prélude fournit deux types pour cela. `Kind` déclare un conteneur qui attend son argument, `this["T"]`. `Apply<F, T>` donne le type du conteneur `F` pour l’argument `T` : `Apply<ListOf, int>` est `int[]`.

```typescript
interface ListOf extends Kind {
  readonly type: this["T"][];
}

interface Family<F extends Kind> {
  make<T>(value: T): Apply<F, T>;
  size<T>(items: Apply<F, T>): int;
}

class Lists implements Family<ListOf> {
  make<T>(value: T): T[] {
    return [value];
  }

  size<T>(items: T[]): int {
    return items.length;
  }
}

function total<F extends Kind, M extends Family<F>>(family: M): int {
  return family.size(family.make(1)) + family.size(family.make("a"));
}

console.log(total<ListOf, Lists>(new Lists()));
```

En Rust, `F` devient un type associé générique : `trait Family { type F<T>; fn make<T>(&self, value: T) -> Self::F<T>; … }`. `Lists` déclare `type F<T> = ListOf<T>;`, avec `type ListOf<T> = Vec<T>;`, et la fonction devient `fn total<M: Family>(family: &M)`.

- Dans une fonction écrite pour tous les conteneurs, une valeur `Apply<F, int>` est opaque. Seules les méthodes de l’interface peuvent la lire : le compilateur refuse de la copier, de la comparer ou de l’afficher.
- Une contrainte ne peut pas fixer le conteneur : remplace `M extends Family<ListOf>` par `F extends Kind, M extends Family<F>`, ou nomme la classe.
- Une classe peut prendre un `Kind`, si un autre paramètre le connaît : `class Shelf<F extends Kind, C extends Container<F>>`. Une classe abstraite peut avoir des méthodes génériques. Voir [genericImpls.ts](examples/genericImpls.ts).
- Une interface qui a une méthode générique ou un paramètre `Kind` ne peut pas être le type d’une valeur. Utilise-la comme contrainte.

Lance [kinds.ts](examples/kinds.ts) avec `rust-ts run examples/kinds.ts`. Il affiche la même sortie que sous Node.js.

### Type associé d’un paramètre (`ReturnType<S["read"]>`)

Une fonction générique peut accepter n’importe quelle source sans connaître le type de ses éléments. Écris `unknown` à la place du type associé dans la contrainte, puis nomme ce type avec `ReturnType<S["read"]>`.

```typescript
/** @associatedType Item */
interface Source<Item> {
  read(): Item;
}

function take<S extends Source<unknown>>(source: S, count: int): ReturnType<S["read"]>[] {
  let items: ReturnType<S["read"]>[] = [];
  for (let i = 0; i < count; i++) items.push(source.read() as ReturnType<S["read"]>);
  return items;
}
```

En Rust, la signature devient `fn take<S: Source>(source: &mut S, count: i32) -> Vec<S::Item>`. Si la fonction copie un élément, le compilateur ajoute `where S::Item: Clone`, aussi chez les fonctions qui l’appellent.

- TypeScript donne le type `unknown` à `source.read()` : le `as ReturnType<S["read"]>` est nécessaire. Il ne produit aucun code Rust.
- `unknown` n’est accepté que dans une contrainte, pour un paramètre marqué `@associatedType`.
- `ReturnType` lit une méthode d’un paramètre de type. `ReturnType<typeof f>` n’est pas pris en charge.

Lance [projections.ts](examples/projections.ts) avec `rust-ts run examples/projections.ts`.

### Fonctions qui renvoient une interface (`impl Trait`)

Tu n’as rien à écrire. Quand une fonction crée toujours la même classe, Rust reçoit `impl Shape` : la valeur n’est pas allouée sur le tas et ses méthodes sont appelées directement.

```typescript
function unit(large: boolean): Shape {
  return large ? new Square(10.0) : new Square(1.0); // → impl Shape
}

function shape(width: double, height: double): Shape {
  if (width === height) return new Square(width);
  return new Rectangle(width, height); // deux classes → Box<dyn Shape>
}
```

La fonction garde `Box<dyn Shape>` dès qu’un seul de ses résultats est rangé dans un tableau ou un champ, renvoyé par une autre fonction, ou placé dans une variable réaffectée. C’est aussi le cas des fonctions avec des contrats. Pour une fonction exportée, rust-ts regarde comment tous les modules du programme utilisent son résultat, sauf dans une application Express ou dans un module partagé par deux programmes qui l’utilisent différemment.

Les arguments suivent la même idée. Une fonction privée `function show(s: Shape)` reçoit `s: &impl Shape` quand chaque appel donne une classe connue : les méthodes sont appelées directement. Elle garde `s: &dyn Shape` si un appel donne une valeur déjà rangée comme `Shape` (un élément de `Shape[]`, un champ), ou si la fonction est exportée, asynchrone ou utilisée comme valeur. Voir [directCalls](examples/directCalls/main.ts).

Une constante de module peut contenir une interface : `const DEFAULT = choose(true);`. Les fonctions la lisent, donc le trait devient `trait Greeter: Send + Sync`. Seule limite : une classe générique ne peut pas se trouver derrière cette interface, et rust-ts le signale. Tu peux aussi donner `this` à une fonction qui attend une interface, ou écrire une fonction locale `(a: Account) => ...`. Voir [interfaceConstants.ts](examples/interfaceConstants.ts).

Lance [returnedShapes.ts](examples/returnedShapes.ts) avec `rust-ts run examples/returnedShapes.ts`.

### Interfaces avec une méthode générique (`enum AnyStore`)

Rust n’a pas de `dyn Store` quand `Store` contient une méthode générique ou un callback. Tu n’as rien à écrire : rust-ts crée un enum des classes que ton programme utilise comme `Store`, et toutes les méthodes fonctionnent.

```typescript
interface Store {
  name(): string;
  read<T>(key: string, parse: (text: string) => T): T;
}

const stores: Store[] = [new Memory(), new Latest()]; // → vec![AnyStore::Memory(..), AnyStore::Latest(..)]

function describe(store: Store): string { // → store: &impl Store
  return store.name() + store.read("a", text => text.length);
}
```

Un champ, un résultat ou une valeur rangée dans un tableau a le type `AnyStore`. L’enum est écrit dans le module de l’interface, même si les classes viennent d’autres fichiers. Les autres interfaces gardent `Box<dyn Shape>`.

Une interface générique a un enum par type utilisé, et une classe générique peut y être rangée :

```typescript
const users: Repo<User> = new Memory<User>();                   // → AnyRepoUser::MemoryUser(..)
const numbers: Repo<int>[] = [new Memory<int>(), new Total()];  // → vec![AnyRepoI32::MemoryI32(..), AnyRepoI32::Total(..)]
```

Si deux programmes d’un dossier partagent le module de l’interface et n’utilisent pas les mêmes classes, chacun écrit son enum dans son propre fichier (`mod any_store`).

Une limite : tu ne peux pas ranger un `Repo<T>` là où `T` est inconnu, par exemple dans un champ d’une classe `Service<T>`. Donne le type (`Repo<int>`) ou ajoute un paramètre `S extends Repo<T>`. Le compilateur te le signale.

Lance [anyStore.ts](examples/anyStore.ts) avec `rust-ts run examples/anyStore.ts`, et [anyRepo.ts](examples/anyRepo.ts) pour les interfaces génériques.

### Chercher et modifier dans un tableau

Ces méthodes donnent les mêmes résultats que sous Node.js :

| TypeScript | Rust |
| --- | --- |
| `xs.indexOf(v)`, `xs.lastIndexOf(v)` | `xs.iter().position(...).map_or(-1, ...)` |
| `xs.at(-1)` | `xs.last().copied()` (type `int \| undefined`) |
| `xs.shift()`, `xs.unshift(v)` | `xs.remove(0)`, `xs.insert(0, v)` |
| `xs.splice(i, n, ...)` | `xs.drain(...)` ou `xs.splice(...)` |
| `xs.reverse()`, `xs.fill(v)` | `xs.reverse()`, `xs.fill(v)` |
| `xs.length = 0` | `xs.clear()` |
| `new Array<int>(n).fill(0)` | `vec![0; n]` |
| `s.indexOf(t)`, `s.lastIndexOf(t)`, `s.at(i)` | recherche dans le texte, avec les index UTF-16 de JavaScript |

- `indexOf` compare des valeurs simples, ou des classes qui ont une méthode `equals`. Pour des objets, utilise `findIndex(x => ...)`.
- `xs.length = n` ne peut que raccourcir le tableau. JavaScript ajouterait des trous : le programme Rust s’arrête avec un message.
- `reverse` et `fill` modifient le tableau. Pour en obtenir un nouveau, écris `[...xs].reverse()`.
- `shift` et `unshift` déplacent tous les éléments. Évite-les dans une longue boucle.
- Une méthode que rust-ts ne connaît pas encore, comme `substr`, est refusée avec un message.
- `a.localeCompare(b)` compare deux textes dans l'ordre du dictionnaire : voir [Ordre du dictionnaire](#ordre-du-dictionnaire-localecompare).

Lance [arrayMethods.ts](examples/arrayMethods.ts) avec `rust-ts run examples/arrayMethods.ts`.

### Accents (`normalize`)

```ts
const bare = name.normalize("NFD").replace(/[\u0300-\u036f]/g, ""); // "Élodie" → "Elodie"
```

- Les formes sont `NFC` (par défaut), `NFD`, `NFKC` et `NFKD`. Écris la forme directement dans l'appel : une variable est refusée.
- En Rust, c'est la bibliothèque `unicode-normalization`, ajoutée seulement si le programme utilise `normalize`.
- Ses tables peuvent être plus récentes que celles de ton Node.js : seuls des caractères ajoutés depuis peu à Unicode peuvent donner un autre résultat.

Voir [accents.ts](examples/accents.ts).

### Ordre du dictionnaire (`localeCompare`)

```ts
words.sort((a, b) => a.localeCompare(b));
products.sort((a, b) => a.shelf.localeCompare(b.shelf, undefined, { numeric: true }));
```

```rust
words.sort_by(|a, b| ({
    let a = a.as_str();
    let b = b.as_str();
    crate::rust_ts_locale_compare(a, b)
}).partial_cmp(&0).unwrap_or(std::cmp::Ordering::Equal));
```

`a.localeCompare(b)` donne -1, 0 ou 1, comme Node.js : les lettres d'abord, puis les accents, puis les majuscules. « étage » est donc à côté de « eta », et non après « zebra ».

- Sans langue, Node.js prend celle de la machine. rust-ts utilise l'ordre commun au français et à l'anglais. Si ta machine est réglée sur une langue qui a son propre ordre, écris la langue.
- Les langues sont celles des dates et des nombres : `fr-FR`, `fr-CA`, `en-US`, `en-GB`, `en-CA` et `sv-SE`. Le suédois place å, ä et ö après z. La langue peut être une variable : une langue inconnue est une `RangeError`.
- Les options s'écrivent dans l'appel. `sensitivity: "base"` ignore les accents et les majuscules, `"accent"` ignore les majuscules. `numeric: true` place `B2` avant `B10`.
- La table contient les lettres latines, grecques et cyrilliques, les accents, la ponctuation et les monnaies. Les autres caractères (chinois, arabe, emoji...) suivent l'ordre de leur code, qui peut différer de celui de Node.js.
- La table ajoute environ 60 Ko au code Rust généré, seulement si le programme utilise `localeCompare`.

Voir [dictionary.ts](examples/dictionary.ts).

### Copier un tableau, parcourir ses indices, chercher à une position

| TypeScript | Rust |
| --- | --- |
| `xs.flat()`, `xs.flatMap(f)` | `xs.concat()`, `xs.iter().map(f).flatten().collect()` |
| `xs.toSorted(f)`, `xs.toSpliced(i, n)`, `xs.with(i, v)` | une copie, puis le changement |
| `xs.findLast(f)`, `xs.findLastIndex(f)`, `xs.reduceRight(f)` | `xs.iter().rev()...` |
| `xs.fill(v, debut, fin)`, `xs.copyWithin(cible, debut, fin)`, `xs.lastIndexOf(v, debut)` | les bornes de JavaScript |
| `for (const [i, x] of xs.entries())` | `for (i, x) in (0_i32..).zip(xs.iter())` |
| `for (const i of xs.keys())` | `for i in 0..xs.len() as i32` |
| `s.charCodeAt(i)`, `s.codePointAt(i)`, `s.substring(a, b)`, `s.concat(t)` | index UTF-16, comme JavaScript |
| `s.indexOf(t, i)`, `s.includes(t, i)`, `s.startsWith(t, i)`, `s.endsWith(t, i)` | recherche à partir d’une position |
| `s.replace("a", m => ...)`, `s.replaceAll("a", m => ...)` | la fonction reçoit le texte trouvé, sa position et le texte entier |
| `NaN`, `Infinity`, `Number.MAX_SAFE_INTEGER` | `f64::NAN`, `f64::INFINITY`, un `double` |

- `s.charCodeAt(i)` donne un `int`. JavaScript renvoie NaN en dehors du texte : le programme Rust s’arrête avec un message. `codePointAt` donne `int | undefined`.
- `flat` retire un seul niveau : écris `xs.flat().flat()` pour deux.
- `toSorted`, `toSpliced`, `with` et `findLast` demandent `"lib": ["ES2023"]` dans ton `tsconfig.json`.

Lance [copiedArrays.ts](examples/copiedArrays.ts) avec `rust-ts run examples/copiedArrays.ts`.

### Réserver de la place dans un tableau

Quand tu connais le nombre approximatif de valeurs à ajouter, utilise `withCapacity<T>(n)`. Rust crée un `Vec<T>` vide avec de la place pour au moins `n` éléments.

```ts
let values = withCapacity<int>(2);
console.log(values.length); // 0
values.push(10, 20, 30);
console.log(values.length); // 3
```

La capacité doit être un entier positif ou nul. Le tableau peut grandir au-delà de la capacité initiale. Sous Node.js, `prelude/node.mjs` vérifie l'argument et renvoie un tableau vide. JavaScript ne permet pas de réserver explicitement la mémoire. Voir [withCapacity.ts](examples/withCapacity.ts).

### Tableaux de taille fixe (`FixedArray`)

`FixedArray<int, 4>` est un tableau dont la longueur ne change jamais. Il devient `[i32; 4]` en Rust, sans allocation sur le tas. La taille peut être un paramètre de type, `N extends number` : le compilateur vérifie alors que les tailles correspondent.

```typescript
function sum<N extends number>(values: FixedArray<int, N>): int {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

class Matrix<R extends number, C extends number> {
  private cells: FixedArray<FixedArray<int, C>, R>;

  constructor(cells: FixedArray<FixedArray<int, C>, R>) {
    this.cells = cells;
  }
}

const row: FixedArray<int, 4> = [1, 2, 3, 4];
const zeros = new Array<int>(64).fill(0) as FixedArray<int, 64>;
const matrix = new Matrix<2, 3>([[1, 2, 3], [4, 5, 6]]);
console.log(sum(row), sum([10, 20]), zeros.length);
```

En Rust : `fn sum<const N: usize>(values: &[i32; N]) -> i32`, `struct Matrix<const R: usize, const C: usize>` et `let zeros = [0; 64];`.

- Un `FixedArray` se lit comme un tableau ordinaire : boucles, `map`, `filter`, `slice`, spread. Une fonction privée qui lit un `int[]` le reçoit sans copie (`&[i32]`). Ailleurs, là où un `int[]` est attendu, il est copié.
- Pour créer un tableau de taille `N`, pars d'un autre : `new Array<int>(xs.length).fill(0) as FixedArray<int, N>`.
- Un `int[]` ne devient pas un `FixedArray` : sa longueur n’est connue qu’à l’exécution. `push`, `pop` et les autres méthodes qui changent la longueur sont refusées.
- `N` est une taille, pas une valeur. Dans la fonction, lis `values.length`.

Lance [fixedArrays.ts](examples/fixedArrays.ts) avec `rust-ts run examples/fixedArrays.ts`.

Une fonction générique, asynchrone, ou qui renvoie le résultat d'une autre fonction (`return make(n * 2)`) reçoit aussi `impl Shape`.

## Types récursifs

Un lien facultatif vers la même interface devient un `Option<Box<Node>>` en Rust. Omettre le champ termine la liste. Le compilateur reconnaît aussi les liens entre deux interfaces mutuellement récursives.

```typescript
interface Node {
  value: int;
  next?: Node;
}

function listSum(node: Node): int {
  return node.value + match(node.next, {
    Some: (next) => listSum(next),
    None: () => 0,
  });
}
```

Dans cet exemple, `match` emprunte le nœud suivant sans recopier la liste. La lecture du lien comme valeur autonome peut copier le sous-arbre. Chaque enfant doit avoir un seul propriétaire. Le compilateur signale notamment les auto-affectations et la réutilisation directe d’un enfant partagé. Les graphes cycliques, les liens récursifs de classes et la déstructuration de ces liens restent hors périmètre.

Exécutez `rust-ts run examples/recursive.ts` pour calculer la somme d’une liste et d’un arbre binaire. Le programme affiche `6 14`.

## Tuples, déstructuration et itération

```ts
function split(cents: int): [int, int] {
  const rest = cents % 100;
  return [(cents - rest) / 100, rest];
}

const [units, rest] = split(1299);
const { name, price } = product;
for (const [name, quantity] of sold) console.log(name, quantity);
const names = Array.from(sold.keys());
```

Un type tuple `[int, string]` devient `(i32, String)`. `t[0]` devient `t.0` (l'indice doit être une constante) et `t.length` devient une constante. `const [a, b] = pair` et `const { x, y } = p` deviennent des motifs Rust (`let (a, b) = pair;`, `let Point { x, y, .. } = p;`). Une valeur encore utilisée ensuite n'est pas déplacée : ses parties copiables sont copiées et les autres empruntées (`ref`). Si la suite du bloc modifie la valeur, chaque partie est copiée à part. Sur un tableau, `const [a, b] = xs` lit `xs[0]` et `xs[1]`, et le programme s'arrête (panic) si le tableau est trop court. Les motifs fonctionnent aussi dans `for...of`.

`for...of` parcourt un `Set`, `m.keys()`, `m.values()` et les paires `[clé, valeur]` d'une `Map`. `new Map([["a", 1]])` et `new Set([1, 2])` acceptent des valeurs initiales. `Array.from(x)` et `[...x]` copient les éléments dans un tableau. Comme en JavaScript, une Map ou un Set parcouru garde l'ordre d'insertion : le programme utilise alors une petite table ordonnée générée à la fin du fichier `.rs` (`OrderedMap`, `OrderedSet`). Un programme qui ne parcourt pas ses collections garde `HashMap` et `HashSet`. Modifier une collection pendant qu'on la parcourt est refusé, avec une suggestion. Voir [inventory.ts](examples/inventory.ts).

Une liste de paires `[clé, valeur]` remplit une collection ou un objet ([entries.ts](examples/entries.ts)) :

```ts
const byId = new Map(players.map(p => [p.id, p]));                       // Map<int, Player>
const points = Object.fromEntries(players.map(p => [p.name, p.points])); // Record<string, int>
const best = Object.fromEntries(Object.entries(points).filter(([, n]) => n >= 90));
byId.forEach((player, id) => console.log(id, player.name));              // la valeur, puis la clé
const copy = new Set(words);                                             // aussi new Map(m), new Set(m.keys())
```

- Dans ces deux appels, `[a, b]` est un tuple : `players.iter().map(|p| (p.id, p.clone())).collect::<HashMap<_, _>>()`. Ailleurs, écris `[a, b] as const` ou `[a, b] as [string, int]`.
- `Object.fromEntries` accepte des clés de type texte ou entier (une clé entière devient un texte), et aussi une `Map`.
- `for (const nom in record)` parcourt les clés, `{ ...autres, [cle]: valeur }` construit un `Record` avec une clé calculée, et `[a, b] = [b, a];` échange deux variables, deux champs ou deux éléments ([objectForms.ts](examples/objectForms.ts)).
- Une étiquette nomme une boucle : `suivant: for (...) { for (...) { continue suivant; } }`. `break` et `continue` quittent alors les boucles intérieures, et `break` peut finir la boucle depuis un `switch` ([labels.ts](examples/labels.ts)).
- L'en-tête d'un `for` accepte plusieurs mises à jour : `for (let i = 0, j = n; i < j; i++, j--)`. `++i` seul sur une ligne, ou dans l'en-tête, vaut `i++` ([commonForms.ts](examples/commonForms.ts)).
- `Array.from({ length: n }, (_, i) => i * 2)` crée un tableau à partir de sa longueur, et `[...Array(n).keys()]` donne `0, 1, ..., n - 1`. En Rust, c'est un intervalle : `(0..n).map(|i| i * 2)`. `Array.from(xs, f)` applique `f` à toute collection, et `[...texte]` donne les caractères d'un texte.
- `structuredClone(x)` donne une copie complète. L'objet d'une classe est refusé, car il perdrait ses méthodes en JavaScript.
- `new Server(8080);` seul sur une ligne est accepté : le constructeur fait le travail.
- `forEach` d'une `Map` ou d'un `Set` suit l'ordre d'insertion. Son `return` passe à l'élément suivant, et ses erreurs atteignent le `try` qui l'entoure. La fonction ne reçoit pas la collection en dernier paramètre.
- `Array.isArray(x)` est connu à la compilation, comme `typeof x` : `true` pour un tableau, un test de présence pour un tableau optionnel (`Array.isArray(u.tags) ? u.tags : []`), `false` pour les autres types. Il est refusé sur une union, dont le type n'est connu qu'à l'exécution.

### Valeurs par défaut, motifs imbriqués et paramètres

```ts
interface Options {
  page?: int;
  size?: int;
}

function describe(options: Options): string {
  // Les valeurs par défaut remplacent les options absentes.
  const { page = 1, size = 20 } = options;
  return `page ${page}, ${size} par page`;
}

// Un paramètre déstructuré : les champs dont la fonction a besoin.
function label({ id, customer }: Order): string {
  return `#${id} pour ${customer.name}`;
}

const { customer: { city } } = order;
const names = orders.map(({ customer }) => customer.name);
const [best = 0] = scores;
```

Le compilateur génère :

```rust
fn describe(options: &Options) -> String {
    // Les valeurs par défaut remplacent les options absentes.
    let page = options.page.unwrap_or(1);
    let size = options.size.unwrap_or(20);
    format!("page {page}, {size} par page")
}

// Un paramètre déstructuré : les champs dont la fonction a besoin.
fn label(order: &Order) -> String {
    let &Order { id, ref customer, .. } = order;
    format!("#{id} pour {}", customer.name)
}
```

- Une valeur par défaut s'applique à un champ facultatif (`unwrap_or`, ou `unwrap_or_else` quand la valeur doit être calculée). Sur un champ toujours présent, elle est ignorée, comme en JavaScript. Sur un tableau, `const [best = 0] = scores` donne `scores.get(0).copied().unwrap_or(0)` : un élément au-delà de la fin prend la valeur par défaut au lieu d'arrêter le programme.
- Un motif imbriqué (`{ customer: { city } }`, `[[item, quantity]]`) lit d'abord le champ sous le nom de sa clé, puis le déstructure.
- La valeur d'un appel (`const { page = 1 } = load()`) est d'abord rangée dans une variable.
- Un paramètre déstructuré prend le nom de son type (`order` pour `Order`), ou `item` et `pair` dans un callback sans type. Le corps commence par le `let` du motif. Un paramètre déstructuré peut avoir une valeur par défaut (`{ x, y }: Point = { x: 0, y: 0 }`).
- `for (const { id, quantity = 1 } of lines)` déstructure chaque élément au début de la boucle.
- Les liaisons que le reste du bloc ne lit jamais sont retirées du motif : `let &(_, quantity) = pair;`.
- Restent hors périmètre : le reste d'objet (`const { a, ...rest } = obj`), une valeur par défaut sur un motif imbriqué, et ces motifs dans l'initialisation d'une boucle `for (...; ...; ...)`.

Essaie `rust-ts run examples/destructuring.ts`. Le même programme tourne sous Node.js avec `node --import tsx examples/destructuring.ts`. `tests/destructuringPatterns.test.ts` le compare à Node.js.

### Spread de tableaux et paramètres rest

```ts
// Les colonnes fixes, puis celles que l'appelant demande.
function columns(extra: string[]): string[] {
  const fixed: string[] = ["sku", "quantity"];
  return [...fixed, ...extra, "total"];
}

// Un total sur un nombre quelconque de montants : total(1, 2) ou total(...amounts).
function total(...amounts: int[]): int {
  let sum = 0;
  for (const amount of amounts) sum += amount;
  return sum;
}

const [header, ...rows] = lines;
order.push(...draft);
order.push(first, second);
const more = ids.concat([3], ids);
```

Le compilateur génère :

```rust
// Les colonnes fixes, puis celles que l'appelant demande.
fn columns(extra: &Vec<String>) -> Vec<String> {
    let fixed: Vec<String> = vec![String::from("sku"), String::from("quantity")];
    {
        let mut items = fixed;
        items.extend_from_slice(extra);
        items.push(String::from("total"));
        items
    }
}

// Un total sur un nombre quelconque de montants : total(1, 2) ou total(...amounts).
fn total(amounts: &Vec<i32>) -> i32 {
    // ...
}

let rows = lines.get(1..).unwrap_or_default().to_vec();
let header = lines[0].clone();
order.extend(draft);
order.extend([first, second]);
```

- Un tableau que le programme n'utilise plus est déplacé (`extend(draft)`), un tableau encore utilisé est copié (`extend_from_slice(&ids)`). Quand tous les tableaux restent utilisés, `[...a, ...b]` devient `[a.as_slice(), b.as_slice()].concat()` : une seule allocation.
- Les éléments d'un `Set` ou des clés d'une `Map` s'ajoutent dans l'ordre d'insertion (`[...cities, "Depot"]`), comme avec `Array.from`.
- `a.concat(b, [x])` donne le même tableau que `[...a, ...b, x]` ; `a` et `b` ne changent pas.
- `list.push(...more)` et `list.push(a, b)` ajoutent tous les éléments. La longueur que renvoie `push` n'est prise en charge que pour une seule valeur.
- `const [first, ...rest] = list` copie les éléments suivants ; `rest` est vide quand la liste est plus courte.
- Un paramètre rest (`...amounts: int[]`) reçoit un tableau : `total(1, 2, 3)` devient `total(&vec![1, 2, 3])`, `total(...amounts)` passe le tableau tel quel.
- Restent hors périmètre : un paramètre rest dans une fonction fléchée, `f(...args)` vers une fonction sans paramètre rest, et `Math.max(...xs)`.

Essaie `rust-ts run examples/arraySpread.ts`. Le même programme tourne sous Node.js avec `node --import tsx examples/arraySpread.ts`. `examples/http/tags.ts` utilise ces spreads dans des routes Express ; `tests/arraySpread.test.ts` compare les deux exemples à Node.js.

## Threads et Mutex

```ts
const hits = new Mutex<int>(0);
let handles: JoinHandle<long>[] = [];
for (const part of parts) {
  handles.push(spawn(() => {
    hits.update(n => n + 1);
    return sum(part);
  }));
}
let total: long = 0;
for (const handle of handles) total += handle.join();
console.log(total, hits.get());
```

`spawn(() => ...)` lance une fonction sur un nouveau thread (`thread::spawn(move || ...)`) et renvoie un `JoinHandle<T>`. `h.join()` attend le thread et donne son résultat ; une erreur (panic) dans le thread arrête aussi le programme. Une boucle `for...of` sur un tableau de handles les consomme.

Les valeurs capturées sont déplacées dans le thread. Une valeur encore utilisée après le `spawn` (ou au tour de boucle suivant) est clonée juste avant, et un paramètre capturé par un thread est pris par valeur : l'appelant le donne sans copie. Un thread ne peut pas modifier une variable capturée ni utiliser `this` : pour partager une valeur modifiable, utilise un `Mutex<T>`, qui devient `Arc<Mutex<T>>`. Ses méthodes sont `get()` (une copie), `set(v)`, `update(n => n + 1)` (remplacement atomique) et `lock(items => items.push(x))` (travail sur place, le résultat du callback est renvoyé). Un Mutex ou un handle ne peut pas encore être un champ d'objet. Node.js ne connaît pas `spawn` ni `Mutex` : ces programmes s'exécutent seulement compilés. Voir [threads.ts](examples/threads.ts).

`m.set(m.get() + 1)` calcule d’abord la nouvelle valeur, puis verrouille le `Mutex` pour l’écrire. Le verrou de `get` est donc relâché avant celui de `set`, ce qui évite l’interblocage. Pour une modification atomique, préfère `update`.

### Canaux, atomiques et RwLock

```ts
const [tx, rx] = channel<long>();          // mpsc::channel::<i64>()
for (let p = 0; p < 4; p++) workers.push(worker(parts[p], tx));
tx.close();                                 // drop(tx)
let total: long = 0;
for (const sum of rx) total += sum;         // for sum in rx.iter()

const hits = new AtomicI32(0);              // Arc<AtomicI32>
spawn(() => { hits.fetchAdd(1); });         // fetch_add(1, Ordering::SeqCst)

const names = new RwLock<string[]>(["Ada"]); // Arc<RwLock<Vec<String>>>
names.read(list => list.length);            // verrou partagé
names.write(list => list.push("Grace"));    // verrou exclusif
```

- **Canaux** : `channel<T>()` renvoie un `Sender<T>` et un `Receiver<T>`. Chaque thread qui capture le `Sender` reçoit sa propre copie. `tx.send(v)` déplace le message, ou le clone s’il sert encore ensuite. `rx.recv()` attend le message suivant et renvoie `None` une fois tous les `Sender` fermés. `rx.tryRecv()` n’attend pas : il renvoie `None` si aucun message n’est déjà arrivé. Une boucle `for (const m of rx)` lit les messages jusqu’à la fermeture de tous les `Sender`. Ferme celui du thread courant avec `tx.close()` avant cette boucle, sinon elle ne s’arrête jamais. Un `Receiver` appartient à un seul thread : le partager est refusé, et utiliser `tx` après `close()` aussi.
- **Atomiques**. `AtomicI32`, `AtomicI64`, `AtomicUsize` et `AtomicBool` proposent `load`, `store`, `swap` et `compareExchange`. Les entiers ont aussi `fetchAdd`, `fetchSub`, `fetchMax` et `fetchMin`. Sans ordre explicite, les opérations utilisent `SeqCst`.
- **RwLock** : `new RwLock(v)` devient `Arc<RwLock<T>>`. `get`, `set` et `update` fonctionnent comme sur un `Mutex`. `read(f)` prend un verrou partagé, donc plusieurs lecteurs peuvent travailler en même temps, mais le callback ne peut pas modifier la valeur. `write(f)` prend le verrou exclusif.

Les atomiques, `Mutex`, `RwLock` et `SpinLock` peuvent être des champs directs d’un objet partagé entre threads. Les extrémités de canaux restent locales. Voir [channels.ts](examples/channels.ts) et [atomicOrders.ts](examples/atomicOrders.ts).

| Opération | Ordres acceptés sous forme de chaînes littérales |
| --- | --- |
| `load`, échec de `compareExchange` | `Relaxed`, `Acquire`, `SeqCst` |
| `store` | `Relaxed`, `Release`, `SeqCst` |
| `swap`, `fetch*`, succès de `compareExchange` | `Relaxed`, `Acquire`, `Release`, `AcqRel`, `SeqCst` |
| `atomicFence(order)` | `Acquire`, `Release`, `AcqRel`, `SeqCst` |

Avec `n.compareExchange(0, 1, "AcqRel", "Acquire")`, le troisième argument règle le succès et le quatrième l’échec. Si seul le succès est indiqué, l’échec reprend cet ordre avec deux adaptations. `Release` devient `Relaxed` et `AcqRel` devient `Acquire`.

`SpinLock<T>` utilise la bibliothèque Rust `spin` et expose `get`, `set`, `update` et `lock`. Réservez-le aux sections critiques courtes. Une attente active consomme du temps processeur. Évitez de reprendre le même verrou dans son callback.

`UnsafeCell<T>` reste local au thread et accepte des valeurs `Copy`. Ses méthodes `read()` et `write(value)` exigent un bloc `unsafe` avec un commentaire `// SAFETY:` justifiant l’absence d’accès incompatibles. La cellule seule ne synchronise aucun accès.

## Propriété partagée : Rc, Weak, RefCell et Arc

Une instance de classe rust-ts a un seul propriétaire, et une copie la duplique. Pour que plusieurs variables partagent la même valeur, comme deux références JavaScript vers un même objet, enveloppe-la dans un `Rc`.

```ts
class Folder {
  name: string;
  children: Rc<RefCell<Folder>>[];
  parent: Weak<RefCell<Folder>>;          // ne garde pas le parent en vie
  constructor(name: string) {
    this.name = name;
    this.children = [];
    this.parent = new Weak<RefCell<Folder>>();
  }
}

function add(parent: Rc<RefCell<Folder>>, child: Rc<RefCell<Folder>>): void {
  child.value.borrowMut(c => { c.parent = parent.downgrade(); });
  parent.value.borrowMut(p => p.children.push(child));
}
```

- `new Rc(v)` devient `Rc::new(v)`. Copier un `Rc` copie le pointeur et non la valeur : `const alias = notes` devient `notes.clone()`, et les deux variables voient les mêmes changements. On lit la valeur par `rc.value`, qui devient `(*rc)`, par exemple `rc.value.name` ou `rc.value.length`. Cette valeur partagée est en lecture seule.
- `rc.downgrade()` donne un `Weak<T>`, qui ne garde pas la valeur en vie. `weak.upgrade()` renvoie `Some(rc)` tant qu’un `Rc` existe encore, puis `None`. `new Weak<T>()` ne désigne encore rien. Un lien `Weak` vers le parent évite les cycles qui empêcheraient de libérer la mémoire.
- `new RefCell(v)` permet de modifier une valeur derrière un `Rc` ou une constante. Ses méthodes sont celles d’un `Mutex` : `get`, `set` et `update`, plus `borrow(f)` pour lire et `borrowMut(f)` pour modifier sur place. Rust vérifie les emprunts à l’exécution.
- `rc.strongCount()` compte les `Rc` qui partagent la valeur. `a.ptrEq(b)` teste s’ils désignent la même valeur, comme le `===` de JavaScript sur deux objets. `===` est refusé sur un `Rc`. Utilise `ptrEq`, ou compare les valeurs avec `a.value === b.value`.
- `new Arc(v)` partage une valeur en lecture seule entre threads. Chaque thread reçoit une copie du pointeur, sans copier la valeur. Pour la modifier, mets un `Mutex` ou un `RwLock` dedans.

Un `Rc`, un `Weak` ou un `RefCell` reste dans son thread : le capturer dans `spawn` est refusé. Modifier `rc.value` directement est aussi refusé : passe par un `RefCell`. Voir [sharedOwnership.ts](examples/sharedOwnership.ts), qui ne s’exécute que compilé.

## Statut

Les étapes 1 à 25 sont terminées. L’étape 14 a donné les [mesures de performance](#performances-mesurées). Les contrats inspirés de [Rattle](https://github.com/anthropics/rattle) sont vérifiés à l’exécution. La commande `verify` couvre un sous-ensemble des fonctions non génériques. Voir [next_steps.md](next_steps.md).

## Contrats

Place les contrats au début du corps de la fonction ou de la méthode.

```ts
function divide(a: int, b: int): int {
  requires(a >= 0);
  requires(b > 0);
  ensures((result: int) => result >= 0);
  return a / b;
}
```

- `requires` vérifie une précondition à chaque appel, même avec `rustc -O`.
- `requires` et `ensures` restent actifs en mode debug et en release. Les retours anticipés et la propagation via `.try()` passent par les mêmes vérifications. Indique le type du résultat pour les valeurs autres que `number`.
- Le compilateur vérifie la pureté des conditions. Il accepte les opérateurs, les lectures de champs, les indices, `length`, certaines fonctions déterministes de `Math` et les fonctions locales dont il peut vérifier le corps et les appels. Il refuse notamment les écritures, les sorties console et `Math.random()`, même dans une fonction auxiliaire.
- Les conditions doivent être booléennes et sans effets de bord. Une violation provoque une panique Rust qui indique la condition (message en anglais : `precondition violated: …`).

### Prouver les contrats : `rust-ts verify`

```sh
rust-ts verify examples/verify.ts
```

Le solveur Z3 cherche une preuve pour chaque fonction pure dont les paramètres et le résultat sont des entiers signés ou non signés ou des booléens. Il vérifie chaque `ensures` sur tous les chemins de retour et le `requires` des fonctions appelées. Il prouve aussi l'absence de division par zéro et de dépassement de capacité. Chaque obligation est `proved`, `counterexample` (avec les valeurs fautives) ou `unproved` (boucle, effet de bord, délai dépassé...). La commande ne réussit que si tout est prouvé. Les vérifications à l'exécution restent actives. Voir [verify.ts](examples/verify.ts).

Le vérificateur modélise les conversions `as` entre entiers et tient compte du signe et de la largeur de chaque opération. Pour `usize` et `isize`, il utilise l’architecture du processus Node.js. Les chaînes, les flottants et les appels produisant un `Result` restent hors de ce sous-ensemble.

Voir [contracts.ts](examples/contracts.ts) pour un exemple avec plusieurs conditions et [traits.ts](examples/traits.ts) pour les interfaces et le polymorphisme.

## WebAssembly

Pour compiler [l’exemple](examples/wasm.ts) et générer les liaisons JavaScript, lance ces commandes depuis la racine du projet.

```sh
rustup target add wasm32-unknown-unknown
npm run build
node dist/index.js build examples/wasm.ts --wasm -o math.wasm
```

Dans un module Node.js placé à côté de `math.mjs` et `math.wasm`, charge les octets du module.

```js
import { readFile } from "node:fs/promises";
import { instantiate } from "./math.mjs";

const math = await instantiate(await readFile(new URL("./math.wasm", import.meta.url)));
console.log(math.addNumbers(2, 3), math.invert(true), math.half(7));
```

Dans un navigateur, utilise `await (await fetch("./math.wasm")).arrayBuffer()` comme argument de `instantiate`. Sans `-o`, les deux fichiers prennent le nom du fichier TypeScript et sont écrits dans son dossier.

Cette première version cible les bibliothèques monofichiers sans dépendance Cargo, sans `main` ni instructions exécutables au niveau du module. Les fonctions exportées doivent être synchrones, sans paramètres génériques, avec des types explicites. Les liaisons conservent les noms TypeScript et acceptent les nombres, les booléens et les retours `void`. Utilise un `BigInt` JavaScript pour `long`. Les types `number` et `int` correspondent à des entiers signés sur 32 bits. Pour les décimales, utilise `float` ou `double`.

## Vues locales

Dans [examples/views.ts](examples/views.ts), `xs.subarray(a, b)` crée une vue de longueur fixe sur un tableau local. La borne de fin est exclue. Les indices négatifs partent de la fin. Pour modifier un élément à travers la vue, déclare le tableau et la vue avec `let`. Rust vérifie que les emprunts sont compatibles.

`subarray` n'existe en JavaScript que sur les tableaux typés. Le prélude de rust-ts le déclare sur les tableaux, et `prelude/node.mjs` l'ajoute à Node.js : `node --import tsx --import ./prelude/node.mjs examples/views.ts` affiche la même chose que `rust-ts run examples/views.ts`. Dans un projet qui dépend de rust-ts, écris `--import rust-ts/prelude/node.mjs`.

Pour `const part = s.slice(a, b)`, le compilateur peut emprunter une tranche de texte au dernier usage de `s`. Les indices restent exprimés en unités UTF-16. Si une borne coupe une paire de substituts, la tranche utilise une chaîne allouée avec le caractère de remplacement U+FFFD. Les valeurs qui doivent devenir propriétaires de leurs données peuvent encore entraîner une copie.

## Retours et champs empruntés

Dans [examples/borrowedReturns.ts](examples/borrowedReturns.ts), la fonction `parser(input: string): Parser` renvoie `{ input }`. Le compilateur relie la durée de vie du champ à celle du paramètre. La fonction `readInput(parser: Parser): string` peut ensuite renvoyer une référence à ce champ. Toute la syntaxe des durées de vie reste dans le Rust généré.

```rust
struct Parser<'a> { input: &'a str }
fn parser<'a>(input: &'a str) -> Parser<'a> { Parser { input } }
fn read_input<'a>(parser: &'a Parser) -> &'a str { parser.input }
```

L'inférence vise les fonctions synchrones qui renvoient une partie d'un argument : un texte, un tableau ou une structure (`p.name`, `rows[i]`, `s.items[0].tags`), y compris les fonctions génériques et exportées. Elle couvre aussi les retours de `xs.subarray(...)` et `s.slice(...)` dans les fonctions privées. Une tranche de texte utilise `Cow<'a, str>` pour pouvoir remplacer un demi-caractère UTF-16 si nécessaire. Une structure privée peut emprunter plusieurs textes ou tableaux, avec une durée de vie par champ. Si deux champs proviennent du même paramètre, la fonction leur attribue la même durée de vie dans son type de retour. Elle est créée par une fonction ou par un littéral (`const e: Entry = { key, value };`). Une vue locale constante reste empruntée tant que sa source n'est ni modifiée, ni déplacée, ni capturée. Les fonctions passées en rappel gardent leur signature possédée. La valeur renvoyée peut aussi être un ternaire (`ok ? p.a : p.b`), la variable d'une boucle ou un texte littéral.

Les méthodes suivent la même règle quand le programme lit une partie du résultat : `top(): Row { return this.rows[0]; }` devient `fn top(&self) -> &Row`, et `table.top().tags.length` ne copie rien. Un texte prêté est affiché ou comparé sans copie. La copie reste là où la valeur est gardée, ou quand l'objet change dans la même expression. Voir [lentParts.ts](examples/lentParts.ts).

Une fonction générique comme `first<T>(xs: T[]): T` peut renvoyer `&T` si toutes les branches lisent un élément du même tableau emprunté. Lire `first(rows).name` ne copie pas la ligne. Si l'appelant garde une valeur indépendante, le compilateur effectue la copie au point d'appel.

Dans une classe `Shelf<T>`, une méthode `first(): T { return this.items[0]; }` peut devenir `fn first(&self) -> &T` si un appel lit directement le résultat, par exemple `shelf.first().name`. Si une branche renvoie un argument extérieur à l'objet, la méthode garde un résultat possédé.

Dans une structure privée utilisée en lecture seule, `items: int[]` peut devenir `items: &'a Vec<i32>`. Le compilateur vérifie les constructions locales et les fonctions qui créent la structure. Si une construction fournit un tableau temporaire ou si la source est modifiée pendant l’emprunt, le champ reste possédé.

Une interface locale peut aussi prêter une valeur. Si toutes les classes renvoient une partie de `this`, une lecture comme `source.top().name` peut faire passer la signature de `top()` à `fn top(&self) -> &Row` dans le trait et toutes ses implémentations. Si une classe construit un nouveau `Row`, toutes gardent un résultat possédé.

Une classe non générique peut fournir une même méthode synchrone à plusieurs interfaces locales non génériques. Les signatures doivent être compatibles. Si une classe construit une nouvelle valeur, toutes les méthodes reliées par cette implémentation partagée gardent un résultat possédé.

Une fonction locale `@blanket` comme `label<T extends Named>(x: T): string { return x.name(); }` peut transmettre la référence de `name()` à travers le trait et la fonction. Cette optimisation couvre un seul trait source local, sans autre argument, si toutes les classes empruntent leur résultat.

Dans un programme compilé avec ses dépendances TypeScript, cette analyse couvre aussi les interfaces importées. Le compilateur regroupe les classes par déclaration d’interface, même si elles se trouvent dans des fichiers différents. Les interfaces exportées par le point d’entrée et les modules partagés entre plusieurs programmes gardent leurs signatures d’origine.

Dans une interface locale `Source<T>`, la méthode `top(): T` peut devenir `fn top(&self) -> &T`. Une classe qui implémente `Source<string>` doit alors fournir `&String`. Si elle peut renvoyer un texte littéral, toutes les implémentations gardent un résultat possédé.

Dans `Shelf<T>`, une méthode `pick<K>(key: K, index: (k: K) => int): T` peut prêter `this.rows[index(key)]`. Le paramètre `K` sert à choisir l’élément. Si le type de retour dépend de `K` ou qu’une branche renvoie un argument de l’appelant, le résultat reste possédé.

Avec `@associatedType Item`, une méthode `read(): Item` peut devenir `fn read(&self) -> &Self::Item` si toutes les implémentations empruntent leur résultat à `this`. Les interfaces qui utilisent `@lends` conservent leur gestion explicite des durées de vie.

Pour un tableau fixe, `first<T, N extends number>(xs: FixedArray<T, N>): T { return xs[0]; }` peut emprunter l’élément sans exiger `T: Clone`. Une méthode peut aussi prêter un champ entier sous la forme `&[Row; N]`. Si le résultat peut provenir de deux paramètres différents, il reste possédé.

Quand le compilateur représente une interface locale par une énumération Rust, chaque variante peut transmettre la référence de la classe sans copie. Par exemple, pour `Source<int>`, une méthode qui renvoie `&T` dans le trait renvoie `&i32` dans l’énumération. Si une variante construit une valeur, cette méthode garde un résultat possédé pour toutes les variantes.

Dans une classe abstraite, même générique, une méthode par défaut peut emprunter son résultat si chaque branche appelle une méthode abstraite de `this` qui renvoie une référence. Par exemple, `pick(i: int): Row { return i < 0 ? this.backup() : this.read(i); }` peut renvoyer `&Row`. Les retours anticipés avec `if` suivent la même règle. Toutes les redéfinitions doivent aussi emprunter leur résultat.

Les fonctions et méthodes peuvent aussi renvoyer une référence pour `rows.find(test)!` ou `rows.findLast(test)!` si le tableau provient du même paramètre ou de `this` sur tous les chemins. Une recherche sans résultat conserve le comportement de `!`.

Sous Node.js, lance l'exemple avec `node --import tsx --import ./prelude/node.mjs examples/async/run.mjs examples/borrowedReturns.ts`.

### Modifier une valeur renvoyée

Comme en JavaScript, une modification faite à travers une valeur renvoyée atteint la valeur d'origine :

```ts
function last(tasks: Task[]): Task { return tasks[tasks.length - 1]; }

last(tasks).minutes = 15;
tasks.find(t => t.id === 1)!.title = "parse files";
last(tasks).spend(5).spend(10); // spend se termine par `return this`
```

rust-ts ajoute alors une variante qui prête en écriture, et garde la fonction qui lit :

```rust
fn last<'a>(tasks: &'a Vec<Task>) -> &'a Task { ... }
fn last_mut<'a>(tasks: &'a mut Vec<Task>) -> &'a mut Task { ... }

last_mut(&mut tasks).minutes = 15;
```

- Cela vaut pour les fonctions, les méthodes (`board.column(1).push(x)`), les autres modules, et `find`, `findLast`, `at` et `get` suivis de `!`.
- Une méthode qui renvoie `this` devient `-> &mut Self`.
- Déclare la valeur modifiée avec `let`.
- Si Rust ne peut pas prêter le résultat (une copie locale renvoyée, un mélange de valeurs neuves et d'éléments, une méthode d'interface), rust-ts refuse la modification avec un message.

Une variable qui garde une partie d'une autre valeur suit la même règle. Si tu la modifies, elle devient une référence mutable :

```ts
let first = tasks[0];
first.minutes = 5;                      // change tasks[0]

let found = tasks.find(t => t.id === 1);
if (found) { found.minutes += 10; }     // change la tâche trouvée
```

```rust
let first = &mut tasks[0];
first.minutes = 5;

if let Some(found) = found.as_deref_mut() { found.minutes += 10; }
```

- Une variable que tu ne modifies pas ne devient pas une référence mutable : son code ne change pas.
- Rust n'autorise qu'un accès à la fois. Si `tasks` sert alors que `first` va encore servir, rust-ts refuse et te dit de finir d'abord avec `first`.
- rust-ts refuse aussi quand il ne peut pas savoir si la valeur est partagée : `let x = ok ? tasks[0] : new Task();`.
- Si tu remets la valeur à sa place (`list.push(1); groups.set(k, list);`), rust-ts garde une copie : le résultat est le même.
- L'inverse est surveillé aussi : si deux noms désignent la même valeur en JavaScript, un changement par l'un suivi d'une lecture par l'autre est refusé. Rust aurait gardé l'ancienne valeur sans rien dire :

```ts
const x = tasks[0];
tasks[0].minutes = 9;
console.log(x.minutes); // refusé : relis tasks[0], ou copie exprès avec { ...tasks[0] }

tasks.push(task);
task.minutes = 5;       // refusé si `tasks` est lu ensuite : change `task` avant de l'ajouter
```

- Les deux noms peuvent être deux parties d'un même objet, même si le rangement et le changement sont dans deux méthodes différentes :

```ts
add(task: Task): void {
  this.all.push(task);
  this.byId.set(task.id, task);
}
finish(id: int): void {
  this.byId.get(id)!.done = true; // refusé : `this.all` garderait l'ancienne valeur
}
```

  Range la valeur à un seul endroit et garde ailleurs son numéro ou son index, ou partage-la avec un `Rc<RefCell<Task>>`.

- Les deux noms peuvent aussi être deux cases d'une même liste :

```ts
tasks[i] = tasks[j];
tasks[i].minutes = 9;   // refusé si `tasks` est lu ensuite : crée une copie, par exemple avec new Task(...)

const grid: int[][] = new Array<int[]>(3).fill([0, 0]);
grid[0][1] = 7;         // refusé si `grid` est lu ensuite : en JavaScript, les trois lignes n'en font qu'une
```

  Remplacer une case met fin au partage. Les tris, les échanges, les décalages et `tasks[i] = tasks[tasks.length - 1]; tasks.pop();` sont donc acceptés.

Voir [writtenReturns.ts](examples/writtenReturns.ts), [changedElements.ts](examples/changedElements.ts) et [elementMoves.ts](examples/elementMoves.ts).

## Arguments variables, constantes et macros d'autres crates

### Un nombre quelconque d'arguments

En Rust, il faudrait une `macro_rules!`. Ici, tu écris un paramètre rest générique :

```ts
function show<A extends Display[]>(...args: A): string {
  let out = "";
  for (const a of args) out += `[${a}]`;
  return out;
}
show(1, "a", true);
```

rust-ts crée une fonction par nombre d'arguments (`show_3<A1, A2, A3>`), où la boucle est écrite en entier. Rien n'est mis dans une `Box`.

- `A extends Display[]` accepte tout ce qui s'affiche, `A extends Shape[]` tout ce qui implémente `Shape`.
- Dans le corps, utilise `for (const a of args)`, `args.length`, `args[0]` ou `autre(...args)`.
- Pas encore possible : `break` et `continue` dans cette boucle, et l'export d'une telle fonction.

Voir [variadics.ts](examples/variadics.ts).

### Une constante calculée par rustc dans une fonction

```ts
function rent(days: int): int {
  /** @const */
  const perDay = price("large"); // price est une fonction @const
  return days * perDay;          // const PER_DAY: i32 = price("large");
}
```

La compilation s'arrête si la valeur dépend de l'exécution. Une fonction `@const` peut aussi recevoir et renvoyer des textes, choisis parmi des textes littéraux ou ses paramètres. Voir [compileTimeTexts.ts](examples/compileTimeTexts.ts).

### Les macros derive de n'importe quelle crate

```ts
import { Builder } from "rust:derive_builder@0.20";

/** @derive(Builder) @builder(setter(into)) */
export interface Job {
  title: string;
  /** @builder(default = "3") */
  retries: int;
}
```

La version va dans `Cargo.toml`. Un tag suivi de parenthèses devient un attribut Rust, sur le type ou sur un champ (`@source()` donne `#[source]`). Pour `serde`, `thiserror` et `clap`, rust-ts choisit la version : importe-les sans `@`. Une macro derive est du code que Cargo télécharge et exécute pendant la compilation : n'importe que des crates en qui tu as confiance.

Voir [crateDerives.ts](examples/crateDerives.ts).

## Libération des ressources avec `using`

Une classe qui déclare une méthode publique synchrone `[Symbol.dispose](): void` reçoit une implémentation de `std::ops::Drop`. Le compilateur applique donc le destructeur à toutes les instances de cette classe, même celles créées avec `let` ou `const`.

```ts
class Guard {
  name: string;
  constructor(name: string) { this.name = name; }
  [Symbol.dispose](): void { console.log("close", this.name); }
}

function main() {
  using outer = new Guard("outer");
  using inner = new Guard("inner");
  drop(inner);
  console.log("done");
}
```

Ce programme affiche `close inner`, puis `done`, puis `close outer`. Sans `drop(inner)`, les deux ressources sont libérées après `done`, dans l’ordre inverse de leur déclaration. Voir [l’exemple complet](examples/dispose.ts) pour les blocs imbriqués et le retour anticipé.

- Une liaison `using` garde la ressource dans son bloc. Tu peux appeler ses méthodes et emprunter sa valeur. Le compilateur refuse de déplacer la liaison par valeur hors du bloc.
- `drop(x)` est une extension de rust-ts. Elle consomme immédiatement une variable locale propriétaire dont le type ne se copie pas implicitement. Toute lecture ultérieure sur le même chemin est refusée. Sous Node.js, `prelude/node.mjs` fournit `drop` pour une ressource déclarée avec `const`. Avec `using`, JavaScript libérerait la ressource une seconde fois en fin de bloc : ce cas ne tourne qu'en natif.
- La libération s’effectue en sortie de bloc, y compris sur `return`, `break`, `continue` et lors de la propagation d’une exception. Les profils natifs générés pour ces programmes activent le déroulement de pile sur panique. Un arrêt brutal du processus ou un profil personnalisé configuré avec `panic = "abort"` peut empêcher cette libération.
- `using a = ..., b = ...` déclare plusieurs ressources. `for (using r of open())` libère chaque valeur à la fin de son tour, pour un générateur ou une classe itérateur.
- `await using x = ...` attend `async [Symbol.asyncDispose]()` sur chaque sortie du bloc. Rust n'a pas de `Drop` asynchrone : le reste du bloc devient un `try { ... } finally { ... }`. Voir [examples/resources.ts](examples/resources.ts).

## Opérateurs sur les classes

TypeScript n'accepte pas `a + b` sur des classes. En rust-ts, une classe implémente une interface d'opérateur du prélude et tu appelles ses méthodes : Node.js exécute ces appels tels quels, et rust-ts les compile en opérateurs Rust ([examples/operators.ts](examples/operators.ts)).

```ts
class Vec2 implements Add<Vec2, Vec2>, Mul<double, Vec2>, Neg<Vec2> {
  x: double;
  y: double;
  constructor(x: double, y: double) { this.x = x; this.y = y; }
  add(other: Vec2): Vec2 { return new Vec2(this.x + other.x, this.y + other.y); }
  mul(k: double): Vec2 { return new Vec2(this.x * k, this.y * k); }
  neg(): Vec2 { return new Vec2(-this.x, -this.y); }
}

// Le milieu d'un segment : en Rust, `&(a + b) * 0.5`.
function middle(a: Vec2, b: Vec2): Vec2 {
  return a.add(b).mul(0.5);
}
```

- `Add`, `Sub`, `Mul`, `Div` et `Rem` prennent le type de l'opérande de droite et celui du résultat. `Neg` ne prend que le type du résultat. Chaque appel devient l'opérateur Rust, `&a + &b`, à travers `impl std::ops::Add for &Vec2`. Les deux opérandes sont seulement empruntés.
- Une méthode d'opérateur lit `this` et son opérande sans les modifier, et renvoie une nouvelle valeur. L'opérande est un nombre ou un objet, de la même classe ou d'une autre : `class Price implements Add<Vat, Price>`.
- `implements Index<int, Value>` transforme `t.get(i)` en `t[i]` (`impl Index`) et `t.set(i, v)` en `t[i] = v` (`impl IndexMut`). `get` renvoie un élément d'un tableau de la classe (`return this.items[i];`), et `set`, facultatif, l'écrit (`this.items[i] = value;`).
- Une méthode `add` sans l'interface reste un appel de méthode ordinaire.
- L'ordre, l'égalité et le hachage (`compareTo`, clés de `Map`) viendront dans une étape suivante.

- Une fonction ou une méthode générique peut demander un opérateur : `function total<T extends Add<T, T>>(xs: T[], zero: T): T` devient `where for<'a> &'a T: std::ops::Add<&'a T, Output = T>`, sans copie des opérandes. L'opérande est `T` ou un nombre. Voir [examples/operatorBounds.ts](examples/operatorBounds.ts).
- Une classe, une interface, un générateur et une méthode générique d'interface acceptent les mêmes bornes : `class Ledger<T extends Add<T, T>>`. Voir [examples/operatorClasses.ts](examples/operatorClasses.ts).
- `T extends Index<int, V>` permet de lire `t.get(i)`, qui devient `t[i]`. Pour écrire aussi, demande `T extends IndexMut<int, V>` : `t.set(i, v)` devient `t[i] = v`. Une classe qui implémente `Index` avec `set` convient déjà. La clé est un entier ou un texte.
- `AddAssign<Rhs>`, `SubAssign`, `MulAssign`, `DivAssign` et `RemAssign` donnent les opérateurs composés : `total.addAssign(prix)` devient `total += &prix`.
- La clé d'un `Index` est un entier de n'importe quelle taille, ou la clé d'un champ `Map` si `get` contient seulement `return this.map.get(key)!;`. Dans ce second cas, `set` reste une méthode.
- `t.set(i, t.get(i) + 1)` devient `t[i] += 1`.

`x!` affirme qu'une valeur optionnelle est présente (`m.get(key)!`). Si elle manque, le programme natif s'arrête avec un message, alors que JavaScript continue avec `undefined`.

## Itérateurs écrits à la main

Une classe qui suit le protocole d'itération de TypeScript devient un itérateur Rust ([examples/classIterators.ts](examples/classIterators.ts)). Node.js exécute la même source avec son propre protocole.

```ts
class Countdown implements IterableIterator<int> {
  n: int;
  constructor(start: int) { this.n = start; }
  next(): IteratorResult<int> {
    if (this.n === 0) return { value: undefined, done: true };
    this.n--;
    return { value: this.n + 1, done: false };
  }
  [Symbol.iterator]() { return this; }
}

for (const i of new Countdown(3)) console.log(i); // Rust : for i in Countdown::new(3)
```

- `next(): IteratorResult<T>` devient `impl Iterator` avec `fn next(&mut self) -> Option<T>`. `{ value: x, done: false }` devient `Some(x)` et `{ value: undefined, done: true }` devient `None`.
- `[Symbol.iterator]() { return this; }` n'a pas d'équivalent en Rust : la structure est son propre itérateur.
- `for...of`, `[...it]` et `Array.from(it)` lisent l'itérateur en place (`it.by_ref()`). Comme en JavaScript, une boucle quittée par `break` laisse les valeurs suivantes pour le lecteur suivant. Une fonction qui lit un itérateur le reçoit en `&mut`.
- Les contraintes dont `next()` a besoin, comme `T: Clone` pour une classe générique, vont sur l'`impl`.
- `const r = it.next()` se lit avec `r.done` et `r.value`, ou avec `const { value, done } = it.next()`. En Rust, `r` est un `Option<T>`. Afficher `r` entier est refusé.
- Les méthodes `map`, `filter`, `take`, `drop`, `flatMap`, `toArray`, `reduce`, `forEach`, `some`, `every` et `find` s'appliquent à un générateur ou à un itérateur de classe, sans tableau intermédiaire.
- Si la classe a une méthode `return()`, une boucle quittée par `break`, `return` ou une erreur l'appelle, comme en JavaScript.

Une collection donne son itérateur avec `[Symbol.iterator]()` ([examples/iterables.ts](examples/iterables.ts)) :

```ts
class Playlist implements Iterable<string> {
  private songs: string[] = [];
  [Symbol.iterator]() { return this.songs[Symbol.iterator](); } // la boucle lit songs sans copie
  *numbered(): Generator<string> {                              // méthode génératrice
    for (let i = 0; i < this.songs.length; i++) yield `${i + 1}. ${this.songs[i]}`;
  }
}
```

`[Symbol.iterator]()` peut aussi renvoyer `new MonIterateur(...)` ou l'appel d'un générateur. Une méthode génératrice peut modifier directement un champ comme `this.n`. Le compilateur partage les champs modifiés entre l'objet et ses générateurs. Les autres champs sont copiés au moment de l'appel.

## Générateurs synchrones

```ts
function* odds(limit: int): Generator<int> {
  for (let i = 0; i < limit; i++) {
    if (i % 2 === 0) continue;
    yield i;
  }
}

for (const value of odds(8)) console.log(value);
```

L'appel crée un itérateur. La première lecture démarre le corps et chaque `yield` le suspend. Un `return;` termine la séquence. Le type de retour explicite peut aussi être `IterableIterator<T>`. Utilise `for...of` pour lire les valeurs une à une, ou `Array.from(it)` et `[...it]` pour collecter les valeurs restantes.

Pour les boucles `for` et `while` avec paramètres numériques ou booléens et variables locales initialisées par des littéraux scalaires, le compilateur génère une structure Rust qui implémente `Iterator`. Pour les corps plus complexes, notamment `for...of` et `try`, une coroutine reprend à chaque lecture sans démarrer Tokio. Les deux formes utilisent un itérateur encapsulé dans une `Box`. Sur une boucle de 300 millions de valeurs, cette `Box` n'a aucun coût mesurable par rapport à la boucle écrite à la main.

`yield* autre()` donne une à une les valeurs d'un autre générateur, d'un tableau ou d'une collection. Un générateur peut avoir des paramètres de type (`function* every<T>(xs: T[]): Generator<T>`). Une boucle quittée tôt termine le générateur : `next()` donne ensuite `done`. Ses blocs `finally` s'exécutent, comme en JavaScript, sur `break`, `return`, une erreur attrapée ou `it.return()` (TypeScript demande alors le type `Generator<int, void>`), et aussi dans `for await`. Une erreur propagée depuis une fonction appelée dans la boucle ferme les générateurs asynchrones quittés, du plus interne au plus externe.

`const x = yield v` reçoit la valeur donnée à `next(x)`. Déclare son type en troisième position :

```typescript
function* average(): Generator<double, void, double> {
  let sum = 0.0, count = 0.0, mean = 0.0;
  while (true) {
    const x = yield mean;
    sum += x;
    count += 1;
    mean = sum / count;
  }
}
const it = average();
it.next();                     // va jusqu'au premier yield
console.log(it.next(4).value); // 4
```

- Un `yield` peut apparaître dans une expression comme `const n = (yield 1) + (yield 2);`. Chaque reprise fournit la valeur du `yield` correspondant.
- Dans `Generator<T, R, N>` et `AsyncGenerator<T, R, N>`, `return v` fournit une valeur de type `R` une seule fois avec `done` à `true`. Les boucles ignorent cette valeur. Les appels suivants renvoient `undefined` dans `value`.
- Un `next()` sans valeur donne `undefined` en JavaScript. Écris `Generator<T, void, N | undefined>` pour l'accepter, par exemple dans un `for...of`. Sinon le programme natif s'arrête avec un message là où le générateur lit la valeur.
- La machine à états peut conserver des nombres, des booléens, des chaînes et des objets simples. Lance `npm run bench:generators` pour comparer ses performances à celles d'une coroutine.
- Avec `AsyncGenerator<T, void, N>`, appelle `await it.next()` pour atteindre le premier `yield`, puis `await it.next(x)` pour lui transmettre une valeur. Une boucle `for await` ne transmet aucune valeur et nécessite donc une entrée facultative `N | undefined`.
- Avec `yield* enfant()`, le premier appel à l'enfant se fait sans argument. Les appels suivants lui transmettent la valeur donnée à `next(x)` jusqu'à sa fin. Les deux générateurs doivent accepter le même type d'entrée. Si le parent accepte une entrée absente, l'enfant doit aussi l'accepter. Un parent asynchrone peut déléguer à un enfant synchrone ou asynchrone.

Voir [examples/sentValues.ts](examples/sentValues.ts).

Essaie `rust-ts run examples/generators.ts` ou `node --import tsx examples/generators.ts`.

## Unions de types primitifs et `const enum`

Une union nommée de types primitifs devient une énumération Rust dont chaque variante contient la valeur ([examples/primitiveUnions.ts](examples/primitiveUnions.ts)). `typeof` distingue les variantes, comme en TypeScript.

```ts
type Key = string | int;

function label(key: Key): string {
  if (typeof key === "string") return key.toUpperCase();
  return `#${key}`; // ici, key est un nombre
}
```

```rust
enum Key { String(String), Number(i32) }

fn label(key: &Key) -> String {
    match key {
        Key::String(key) => { return key.to_uppercase(); }
        &Key::Number(key) => { return format!("#{key}"); }
    }
}
```

- Chaque branche d'un test `typeof`, le `else` compris, voit sa variante. Le code qui suit un `if (typeof ...) return ...;` voit l'autre variante.
- L'union s'affiche comme sa valeur (`impl Display`) : `console.log(key)`, `${key}` et `keys.join(",")` donnent le même texte que Node.js.
- Une union contient au plus un type de chaque sorte pour `typeof` : `int | double` est refusé, car les deux sont des `number`.
- L'union doit porter un nom (`type Key = ...`). Les unions de littéraux (`"a" | "b"`) ne sont pas encore prises en charge.
- Un `const enum` est compilé comme un `enum`.
