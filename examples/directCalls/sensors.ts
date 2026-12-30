export interface Sensor {
  name(): string;
  read(): double;
}

class Thermometer implements Sensor {
  private celsius: double;

  constructor(celsius: double) {
    this.celsius = celsius;
  }

  name(): string {
    return "thermometer";
  }

  read(): double {
    return this.celsius;
  }
}

export class Barometer implements Sensor {
  name(): string {
    return "barometer";
  }

  read(): double {
    return 1013.25;
  }
}

// Always the same class, and every module only reads the result → impl Sensor
export function thermometer(celsius: double): Sensor {
  return new Thermometer(celsius);
}

// main.ts stores a result in an array → Box<dyn Sensor>
export function spare(celsius: double): Sensor {
  return new Thermometer(celsius);
}
