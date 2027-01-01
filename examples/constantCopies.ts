// The objects of a module constant are shared by the whole program. rust-ts copies them when they
// are stored elsewhere, so a change of such a copy is refused: `PLANS` would keep the old object.
// Copy the object on purpose, then change it.
interface Plan {
  name: string;
  price: int;
  options: string[];
}

const PLANS: Plan[] = [
  { name: "basic", price: 10, options: ["mail"] },
  { name: "team", price: 30, options: ["mail", "chat"] },
];
const DEFAULT_OPTIONS: string[] = ["mail"];

// Every part that changes later is copied: the plans, and their lists of options.
function ownPlans(): Plan[] {
  return PLANS.map(p => ({ ...p, options: [...p.options] }));
}

class Cart {
  plan: Plan;
  options: string[];

  constructor(name: string) {
    this.plan = { ...PLANS.find(p => p.name === name)!, options: [] };
    this.options = [...DEFAULT_OPTIONS];
  }

  add(option: string, cost: int): void {
    this.options.push(option);
    this.plan.price += cost;
  }
}

function run(): void {
  let plans = ownPlans();
  plans[0].price = 12;
  plans[0].options.push("files");
  console.log(plans[0].price, plans[0].options.length);

  let cart = new Cart("team");
  cart.add("files", 5);
  console.log(cart.plan.price, cart.options.length);

  // Another order of the same plans, and one more: no plan changes.
  let sorted = [...PLANS].sort((a, b) => b.price - a.price);
  sorted.push({ name: "free", price: 0, options: [] });
  console.log(sorted[0].name, sorted.length);

  // The constants did not move.
  for (const p of PLANS) console.log(p.name, p.price, p.options.length);
  console.log(DEFAULT_OPTIONS.length);
}

run();
