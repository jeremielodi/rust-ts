// Rust support code appended to programs that iterate a Map or a Set: insertion-ordered
// collections with the HashMap / HashSet methods the generator uses, iterating like JavaScript.
// rust-ts compiles with plain rustc (no crates), so it cannot use indexmap.

const HEADER = "// rust-ts runtime: Map and Set that iterate in insertion order, like JavaScript.";

const ORDERED_MAP = `#[derive(Clone)]
pub struct OrderedMap<K, V> {
    index: std::collections::HashMap<K, usize>,
    entries: Vec<Option<(K, V)>>,
}

#[allow(dead_code)]
impl<K: std::hash::Hash + Eq + Clone, V> OrderedMap<K, V> {
    pub fn new() -> Self {
        OrderedMap { index: std::collections::HashMap::new(), entries: Vec::new() }
    }
    pub fn len(&self) -> usize {
        self.index.len()
    }
    pub fn get<Q: std::hash::Hash + Eq + ?Sized>(&self, key: &Q) -> Option<&V> where K: std::borrow::Borrow<Q> {
        let i = *self.index.get(key)?;
        self.entries[i].as_ref().map(|e| &e.1)
    }
    pub fn get_mut<Q: std::hash::Hash + Eq + ?Sized>(&mut self, key: &Q) -> Option<&mut V> where K: std::borrow::Borrow<Q> {
        let i = *self.index.get(key)?;
        self.entries[i].as_mut().map(|e| &mut e.1)
    }
    pub fn contains_key<Q: std::hash::Hash + Eq + ?Sized>(&self, key: &Q) -> bool where K: std::borrow::Borrow<Q> {
        self.index.contains_key(key)
    }
    /** An existing key keeps its position, as in JavaScript. */
    pub fn insert(&mut self, key: K, value: V) -> Option<V> {
        if let Some(&i) = self.index.get(&key) {
            return self.entries[i].as_mut().map(|e| std::mem::replace(&mut e.1, value));
        }
        self.index.insert(key.clone(), self.entries.len());
        self.entries.push(Some((key, value)));
        None
    }
    pub fn entry(&mut self, key: K) -> OrderedEntry<'_, K, V> {
        OrderedEntry { map: self, key }
    }
    pub fn remove<Q: std::hash::Hash + Eq + ?Sized>(&mut self, key: &Q) -> Option<V> where K: std::borrow::Borrow<Q> {
        let i = self.index.remove(key)?;
        let removed = self.entries[i].take().map(|e| e.1);
        // Drop the holes once they outnumber the entries.
        if self.entries.len() > 16 && self.index.len() * 2 < self.entries.len() {
            self.entries.retain(|e| e.is_some());
            for (i, e) in self.entries.iter().enumerate() {
                if let Some((k, _)) = e {
                    *self.index.get_mut::<K>(k).expect("missing ordered map key") = i;
                }
            }
        }
        removed
    }
    pub fn clear(&mut self) {
        self.index.clear();
        self.entries.clear();
    }
    pub fn iter(&self) -> impl Iterator<Item = (&K, &V)> {
        self.entries.iter().flatten().map(|e| (&e.0, &e.1))
    }
    pub fn iter_mut(&mut self) -> impl Iterator<Item = (&K, &mut V)> {
        self.entries.iter_mut().flatten().map(|e| (&e.0, &mut e.1))
    }
    pub fn keys(&self) -> impl Iterator<Item = &K> {
        self.entries.iter().flatten().map(|e| &e.0)
    }
    pub fn values(&self) -> impl Iterator<Item = &V> {
        self.entries.iter().flatten().map(|e| &e.1)
    }
    pub fn values_mut(&mut self) -> impl Iterator<Item = &mut V> {
        self.entries.iter_mut().flatten().map(|e| &mut e.1)
    }
}

#[allow(dead_code)]
pub struct OrderedEntry<'a, K, V> {
    map: &'a mut OrderedMap<K, V>,
    key: K,
}

#[allow(dead_code)]
impl<'a, K: std::hash::Hash + Eq + Clone, V> OrderedEntry<'a, K, V> {
    pub fn or_insert(self, default: V) -> &'a mut V {
        let i = match self.map.index.get(&self.key) {
            Some(&i) => i,
            None => {
                let i = self.map.entries.len();
                self.map.index.insert(self.key.clone(), i);
                self.map.entries.push(Some((self.key, default)));
                i
            }
        };
        &mut self.map.entries[i].as_mut().unwrap().1
    }
}

impl<K: std::hash::Hash + Eq + Clone, V: PartialEq> PartialEq for OrderedMap<K, V> {
    fn eq(&self, other: &Self) -> bool {
        self.len() == other.len() && self.iter().all(|(k, v)| other.get(k) == Some(v))
    }
}

impl<K: std::fmt::Debug, V: std::fmt::Debug> std::fmt::Debug for OrderedMap<K, V> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_map().entries(self.entries.iter().flatten().map(|e| (&e.0, &e.1))).finish()
    }
}

impl<K: std::hash::Hash + Eq + Clone, V> std::iter::FromIterator<(K, V)> for OrderedMap<K, V> {
    fn from_iter<I: IntoIterator<Item = (K, V)>>(items: I) -> Self {
        let mut map = OrderedMap::new();
        for (k, v) in items {
            map.insert(k, v);
        }
        map
    }
}`;

const ORDERED_SET = `#[derive(Clone)]
pub struct OrderedSet<T> {
    index: std::collections::HashMap<T, usize>,
    entries: Vec<Option<T>>,
}

#[allow(dead_code)]
impl<T: std::hash::Hash + Eq + Clone> OrderedSet<T> {
    pub fn new() -> Self {
        OrderedSet { index: std::collections::HashMap::new(), entries: Vec::new() }
    }
    pub fn len(&self) -> usize {
        self.index.len()
    }
    pub fn contains<Q: std::hash::Hash + Eq + ?Sized>(&self, value: &Q) -> bool where T: std::borrow::Borrow<Q> {
        self.index.contains_key(value)
    }
    pub fn insert(&mut self, value: T) -> bool {
        if self.index.contains_key(&value) {
            return false;
        }
        self.index.insert(value.clone(), self.entries.len());
        self.entries.push(Some(value));
        true
    }
    pub fn remove<Q: std::hash::Hash + Eq + ?Sized>(&mut self, value: &Q) -> bool where T: std::borrow::Borrow<Q> {
        let Some(i) = self.index.remove(value) else { return false };
        self.entries[i] = None;
        // Drop the holes once they outnumber the elements.
        if self.entries.len() > 16 && self.index.len() * 2 < self.entries.len() {
            self.entries.retain(|e| e.is_some());
            for (i, e) in self.entries.iter().enumerate() {
                if let Some(v) = e {
                    *self.index.get_mut::<T>(v).expect("missing ordered set value") = i;
                }
            }
        }
        true
    }
    pub fn clear(&mut self) {
        self.index.clear();
        self.entries.clear();
    }
    pub fn iter(&self) -> impl Iterator<Item = &T> {
        self.entries.iter().flatten()
    }
}

impl<T: std::hash::Hash + Eq + Clone> PartialEq for OrderedSet<T> {
    fn eq(&self, other: &Self) -> bool {
        self.len() == other.len() && self.iter().all(|v| other.contains(v))
    }
}

impl<T: std::fmt::Debug> std::fmt::Debug for OrderedSet<T> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_set().entries(self.entries.iter().flatten()).finish()
    }
}

impl<T: std::hash::Hash + Eq + Clone> std::iter::FromIterator<T> for OrderedSet<T> {
    fn from_iter<I: IntoIterator<Item = T>>(items: I) -> Self {
        let mut set = OrderedSet::new();
        for v in items {
            set.insert(v);
        }
        set
    }
}`;

/** Support code for the collections that are iterated (`HashMap`, `HashSet`), or nothing. */
export function runtimeCode(ordered: ReadonlySet<string>): string | undefined {
  const parts = [ordered.has("HashMap") ? ORDERED_MAP : "", ordered.has("HashSet") ? ORDERED_SET : ""].filter(Boolean);
  return parts.length ? [HEADER, ...parts].join("\n\n") : undefined;
}
