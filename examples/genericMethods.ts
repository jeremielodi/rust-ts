interface Entry<K, V> {
  key: K;
  value: V;
}

class Label<K> {
  key: K;

  constructor(key: K) {
    this.key = key;
  }

  withValue<V>(value: V): Entry<K, V> {
    return { key: this.key, value };
  }
}

class Lists {
  static first<T>(items: T[]): T {
    return items[0];
  }
}

const label = new Label("score");
const score = label.withValue<int>(42);
const status = label.withValue("ready");
console.log(score.key, score.value, status.value.toUpperCase());
console.log(Lists.first<string>(["Ada", "Grace"]));
