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
rust-ts build app.ts               # écrit app.rs et app (app.exe sous Windows)
rust-ts build app.ts --native -o demo
rust-ts run app.ts                 # compile puis exécute
rust-ts verify app.ts              # prouve les contrats avec le solveur Z3
rust-ts test                       # cherche les tests dans le dossier courant
rust-ts test examples/modules      # limite la recherche à un dossier
rust-ts test examples/modules/checks.ts -- addition
```

`build` et `run` écrivent le Rust à côté du fichier source. L’option `-o` choisit alors le chemin de l’exécutable. Les fichiers de sortie existants sont remplacés. `--native` optimise pour le processeur local et peut limiter la portabilité. `run` transmet les arguments placés après `--`, les flux standard et le code de sortie du programme. Les erreurs de `rustc` renvoient au fichier `.rs` généré.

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
- Les imports nommés couvrent les fonctions, classes, interfaces, enums et unions exportées. Les alias sont disponibles pour les fonctions. Les types conservent leur nom d’origine.
- Réserve `main` et les instructions exécutables au fichier d’entrée. Les dépendances peuvent déclarer des fonctions et des types privés.
- Le compilateur signale les cycles, les symboles non exportés et les fichiers manquants. Les imports par défaut, les espaces de noms, les réexportations et les paquets npm restent hors périmètre.
- `--ast` affiche les imports du fichier demandé. La vérification formelle avec `verify` reste limitée aux programmes autonomes dans un seul fichier.

## Analyse TypeScript avec Oxc

La CLI utilise `oxc-parser` pour toutes les commandes, y compris `--ast`. Oxc lit le TypeScript, fournit les positions des commentaires et signale les erreurs de syntaxe et de portée. [L’adaptateur](src/parser.ts) transforme son arbre en AST rust-ts, celui qu’affiche `--ast`. Le compilateur applique ensuite les règles du langage, déduit les emprunts et génère le Rust.

Une construction reconnue par Oxc doit encore avoir une traduction Rust pour être utilisable. La vérification complète des types TypeScript reste disponible avec `npx tsc -p examples` depuis le dépôt. Le paquet CLI utilise TypeScript uniquement pendant sa construction.

## Le langage

- Types précis via [prelude/rust-ts.d.ts](prelude/rust-ts.d.ts) : `int` (= `number`, i32), `long`, `double`, `float`, `i64`, `u8`...
- `let` = modifiable, `const` = immuable ; `export` = public ; `function main(): int` = code de sortie.
- Le compilateur refuse `null`, `any`, l’héritage de classes et `try/catch`. Il accepte `undefined` uniquement pour sauter un argument facultatif ou doté d’une valeur par défaut.
- `Option` / `Result` (`Some`, `None`, `Ok`, `Err`), `match(valeur, { Ok: (v) => ..., Err: (e) => ... })`, propagation `f().try()` (→ `?`).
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

Le ternaire exige un booléen et évalue uniquement la branche choisie. `throw new Error(message)` produit un `panic!` Rust et arrête le programme. Pour une erreur que l’appelant peut traiter, utilise `Result<T, E>`. Voir [defaults.ts](examples/defaults.ts).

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

`parseInt(texte)` renvoie un `Result<int, string>`. La base par défaut est 10 et les bases de 2 à 36 sont acceptées. Les espaces aux extrémités sont ignorés. La chaîne entière doit être valide et tenir dans le type demandé. Ainsi, `parseInt("7x")` et `parseInt<u8>("256")` renvoient une erreur. Ce comportement diffère de celui de JavaScript.

### Chaînes Unicode

Dans [conversions.ts](examples/conversions.ts), `"é🌍!".length` vaut 4 unités UTF-16 et `"é🌍!".chars().length` vaut 3 valeurs scalaires Unicode.

- `split(séparateur, limite)` accepte un séparateur texte et une limite facultative. Il conserve les champs vides.
- `slice(début, fin)` utilise des indices UTF-16, accepte les indices négatifs et exclut la borne de fin. `"é🌍!".slice(1, -1)` renvoie `"🌍"`.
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

### Méthodes de tableaux

```ts
const values = [1, 2, 3, 4, 5, 6];
const factor = 3;
const scaled = values.filter(n => n % 2 === 0).map(n => n * factor);
console.log(scaled.join(", "));  // 6, 12, 18
console.log(values.includes(3)); // true
```

`filter` conserve les éléments qui satisfont une condition booléenne. `map` transforme chaque élément. Les deux méthodes acceptent une fonction fléchée en ligne avec au plus deux paramètres, la valeur et son indice. Tu peux utiliser une expression ou un bloc qui se termine par `return`. Voir [arrays.ts](examples/arrays.ts) pour un exemple avec des chaînes et un indice.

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
| `sort((a, b) => a - b)` | Trie sur place. Déclare le tableau avec `let`. Pour une classe avec `compareTo`, tu peux écrire `sort()`. |
| `slice(1, -1)` | Exclut le premier et le dernier élément. Les bornes sont limitées à la taille du tableau. |
| `forEach((x, i) => { total += x * i; })` | Exécute une action pour chaque élément. |

Dans [iterators.ts](examples/iterators.ts), `values.slice(1, -1).map(scale)` emprunte une tranche du tableau. Une tranche stockée séparément garde sa propre copie. Le compilateur fusionne les chaînes simples de `map` et `filter` sur des valeurs copiables. Les blocs et les appels de fonctions conservent l’ordre d’évaluation par étape.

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

Le compilateur utilise l’interface attendue pour construire une structure Rust. Ce type peut venir d’une annotation, d’un paramètre, d’un champ ou du type de retour. Les champs abrégés comme `{ name }` sont acceptés. Un champ facultatif absent devient `None`, et sa valeur devient `Some(valeur)` lorsqu’il est fourni. La syntaxe `{ ...autre }` reste à implémenter. Voir [objects.ts](examples/objects.ts).

Les chaînes entre accents graves acceptent les retours à la ligne et les expressions entre `${...}`. Pour stocker une chaîne interpolée, le compilateur utilise `format!`. Dans `console.log`, il intègre directement le texte et les expressions à `println!`. Voir [templates.ts](examples/templates.ts).

## Map et Set

```ts
let counts = new Map<string, int>();
counts.set(word, (counts.get(word) ?? 0) + 1);
let seen = new Set<string>();
seen.add(word);
console.log(counts.size, seen.has("a"));
```

`Map<K, V>` devient `HashMap<K, V>` et `Set<T>` devient `HashSet<T>`. Les méthodes prises en charge sont `get`, `set`, `has`, `delete`, `clear` et `size` (`add` pour un Set). Combine `get` avec `??` pour fournir une valeur de repli. Un compteur `m.set(k, (m.get(k) ?? 0) + 1)` est traduit en une seule recherche dans la table. Les clés peuvent être des entiers, des chaînes, des booléens, des caractères, des enums ou des classes qui respectent les règles d’égalité et de hachage ci-dessous. Une collection modifiée se déclare avec `let`. Voir [wordcount.ts](examples/wordcount.ts) et [duplicates.ts](examples/duplicates.ts).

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

`compareTo` doit définir un ordre total et renvoyer zéro exactement lorsque les valeurs sont égales. Sans `equals`, le compilateur utilise ce zéro pour définir l’égalité. Ces méthodes doivent laisser les objets inchangés. Le compilateur vérifie leurs signatures et les emprunts, mais ne prouve pas ces propriétés mathématiques.

Sans fabrique explicite, le Rust généré implémente aussi `Default` si le constructeur public peut être appelé sans argument. Il réutilise alors les initialisations de la classe et les valeurs par défaut du constructeur.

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

## Fonctions et classes génériques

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

Les paramètres de type se déclarent sur les fonctions et les classes. Les méthodes peuvent employer ceux de leur classe. Les paramètres propres à une méthode, les interfaces génériques, les contraintes multiples et les types par défaut restent à implémenter.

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

## Statut

Les étapes 1 à 13 et 15 à 25 sont terminées. Les mesures de performance de l’étape 14 sont reportées. Les contrats inspirés de [Rattle](https://github.com/anthropics/rattle) sont vérifiés à l’exécution. La commande `verify` couvre un sous-ensemble des fonctions non génériques. Voir [next_steps.md](next_steps.md).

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
- `ensures` vérifie la valeur retournée lorsque les assertions de débogage Rust sont actives. Les retours anticipés et la propagation via `.try()` passent par les mêmes vérifications. Indique le type du résultat pour les valeurs autres que `number`.
- Les conditions doivent être booléennes et sans effets de bord. Une violation provoque une panique Rust qui indique la condition (message en anglais : `precondition violated: …`).

### Prouver les contrats : `rust-ts verify`

```sh
rust-ts verify examples/verify.ts
```

Le solveur Z3 cherche une preuve pour chaque fonction pure dont les paramètres et le résultat sont des entiers signés ou non signés ou des booléens. Il vérifie chaque `ensures` sur tous les chemins de retour et le `requires` des fonctions appelées. Il prouve aussi l'absence de division par zéro et de dépassement de capacité. Chaque obligation est `proved`, `counterexample` (avec les valeurs fautives) ou `unproved` (boucle, effet de bord, délai dépassé...). La commande ne réussit que si tout est prouvé. Les vérifications à l'exécution restent actives. Voir [verify.ts](examples/verify.ts).

Le vérificateur modélise les conversions `as` entre entiers et tient compte du signe et de la largeur de chaque opération. Pour `usize` et `isize`, il utilise l’architecture du processus Node.js. Les chaînes, les flottants et les appels produisant un `Result` restent hors de ce sous-ensemble.

Voir [contracts.ts](examples/contracts.ts) pour un exemple avec plusieurs conditions et [traits.ts](examples/traits.ts) pour les interfaces et le polymorphisme.
