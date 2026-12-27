interface Page<T> {
  items: T[];
  next?: string;
}

interface Entry<K, V> {
  key: K;
  value: V;
}

function single<T>(item: T): Page<T> {
  return { items: [item] };
}

const page: Page<Entry<int, string>> = {
  items: [{ key: 7, value: "Ada" }],
  next: "cursor"
};
console.log(page.items[0].key, page.items[0].value, page.next ?? "end");
const numbers = single(42);
console.log(numbers.items[0], numbers.next ?? "end");
