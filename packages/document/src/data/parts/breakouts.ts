// Small boards with one job, by Adafruit: sensors, sound, drivers, power, clocks, radio. Their drawings are in inches, and so is this table.
import type { LibraryPart, Lump, PartGroup, PartTable, Port, XY } from './shape';

const IN = 25.4;
const mm = (x: number): number => Number((x * IN).toFixed(2));
const at = ([x, y]: XY): XY => [mm(x), mm(y)];
/** Four holes, or the two along the back, from the middle of the board. */
const four = (x: number, y: number): XY[] => [[-x / 2, -y / 2], [x / 2, -y / 2], [x / 2, y / 2], [-x / 2, y / 2]];
const back = (x: number, y: number): XY[] => [[-x / 2, y], [x / 2, y]];

const THICK = 1.6;
const QT = 'the thickness of the board (1.6) and the size of its two small sockets';

interface Small {
  readonly label: string;
  readonly group: PartGroup;
  readonly words: string;
  /** In inches. */
  readonly size: XY;
  readonly holes: readonly XY[];
  /** How high it is with everything on it, in mm. Without it: as high as its small sockets, 4.6. */
  readonly high?: number;
  /** The guide whose drawing gives the outline and the holes. */
  readonly guide: string;
  /** Whether it has the two small sockets for a cable, STEMMA QT, left and right. */
  readonly qt?: false;
  /** Higher pieces, in mm. */
  readonly more?: readonly Lump[];
  readonly ports?: readonly Port[];
  readonly note?: string;
  readonly guessed?: string;
}

function small(s: Small): LibraryPart {
  // Each half is rounded, so that both sides are.
  const [w, h] = s.size.map((x) => 2 * mm(x / 2)) as [number, number];
  const holes = s.holes.map(at);
  const high = s.high ?? 4.6;
  const qt = s.qt !== false;
  const sockets: Port[] = qt ? (['left', 'right'] as const).map((edge) => ({ name: 'STEMMA QT', edge, at: 0, wide: 6, high: 3 })) : [];
  return {
    label: s.label,
    group: s.group,
    words: `Adafruit breakout module ${qt ? 'STEMMA QT Qwiic I2C ' : ''}${s.words}`,
    sits: 'on',
    solids: [
      { from: 0, to: THICK, box: [w, h], corner: 2.5 },
      { from: THICK - 0.1, to: s.more || qt ? THICK + 1.2 : high, box: [w * 0.45, h * 0.4] },
      ...(qt ? ([-1, 1] as const).map((k): Lump => ({ from: THICK - 0.1, to: THICK + 3, box: [4.5, 6], at: [k * (w / 2 - 2.25), 0] })) : []),
      ...(s.more ?? []),
    ],
    cuts: holes.map((p) => ({ from: -1, to: THICK + 1, round: 2.54, at: p })),
    ...(holes.length > 0 && { screws: { size: 'M2.5', at: holes } }),
    ...((qt || s.ports) && { ports: [...sockets, ...(s.ports ?? [])] }),
    note: [s.note, 'boards of other makers with the same chip have other holes'].filter((x) => x).join('; '),
    source: `https://learn.adafruit.com/${s.guide}`,
    guessed: [s.guessed, qt ? QT : 'the thickness of the board (1.6)', 'the size of the small pieces on it'].filter((x) => x).join(', '),
  };
}

/** The usual board: 1.0 x 0.7 inch, with four holes or with the two along the back. */
const usual = (label: string, group: PartGroup, words: string, guide: string, holes: 2 | 4 = 4, more: Partial<Small> = {}): LibraryPart =>
  small({ label, group, words, guide, size: [1, 0.7], holes: holes === 4 ? four(0.8, 0.5) : back(0.8, 0.25), ...more });

const FROM_SHOP = 'its height is from its shop page';

export const BREAKOUTS: PartTable = {
  // What the air is like.
  'adafruit-bme280': usual('BME280 temperature, humidity and pressure sensor (Adafruit)', 'Sensors', 'barometer weather climate environmental altitude', 'adafruit-bme280-humidity-barometric-pressure-temperature-sensor-breakout', 2),
  'adafruit-bme680': usual('BME680 air quality, temperature, humidity and pressure sensor (Adafruit)', 'Sensors', 'gas VOC barometer weather climate environmental BME688', 'adafruit-bme680-humidity-temperature-barometic-pressure-voc-gas', 2),
  'adafruit-bmp390': usual('BMP390 pressure and altitude sensor (Adafruit)', 'Sensors', 'barometer altimeter BMP388 drone', 'adafruit-bmp388-bmp390-bmp3xx', 2),
  'adafruit-aht20': usual('AHT20 temperature and humidity sensor (Adafruit)', 'Sensors', 'climate weather environmental', 'adafruit-aht20'),
  'adafruit-sht31': usual('SHT31 temperature and humidity sensor (Adafruit)', 'Sensors', 'climate weather environmental Sensirion', 'adafruit-sht31-d-temperature-and-humidity-sensor-breakout', 2),
  'adafruit-sht40': usual('SHT40 temperature and humidity sensor (Adafruit)', 'Sensors', 'climate weather environmental Sensirion SHT41 SHT45', 'adafruit-sht40-temperature-humidity-sensor'),
  'adafruit-sgp30': usual('SGP30 air quality sensor (Adafruit)', 'Sensors', 'gas VOC CO2 environmental Sensirion', 'adafruit-sgp30-gas-tvoc-eco2-mox-sensor'),
  'adafruit-sgp40': usual('SGP40 air quality sensor (Adafruit)', 'Sensors', 'gas VOC environmental Sensirion', 'adafruit-sgp40'),
  'adafruit-scd40': small({ label: 'SCD40 CO2, temperature and humidity sensor (Adafruit)', group: 'Sensors', words: 'carbon dioxide air quality environmental Sensirion SCD41', size: [1, 0.9], holes: four(0.8, 0.7), high: 7.7, more: [{ from: 1.5, to: 7.7, box: [10.1, 10.1], at: [0, 0] }], guide: 'adafruit-scd-40-and-scd-41', guessed: 'the place of the sensor on it', note: `it needs air: leave an opening near it; ${FROM_SHOP}` }),
  'adafruit-scd30': small({ label: 'SCD-30 CO2, temperature and humidity sensor (Adafruit)', group: 'Sensors', words: 'SCD30 carbon dioxide air quality environmental Sensirion NDIR', size: [2, 1], holes: four(1.8, 0.8), high: 8.8, qt: false, more: [{ from: 1.5, to: 8.8, box: [35, 23], at: [2, 0] }], guide: 'adafruit-scd30', guessed: 'the size and the place of the sensor on it', note: `it needs air: leave an opening near it; ${FROM_SHOP}` }),
  'adafruit-pmsa003i': small({ label: 'PMSA003I dust sensor (Adafruit)', group: 'Sensors', words: 'PM2.5 particle smoke air quality environmental', size: [1.4, 2], holes: [[-0.6, -0.9], [0.6, -0.9], [-0.6, 0.9]], high: 13.6, qt: false, more: [{ from: 1.5, to: 13.6, box: [35, 38], at: [0, 6.3] }], guide: 'pmsa003i', guessed: 'that its holes are 0.1 inch from the edges, and the size of the sensor on it', note: `a fourth hole is near the middle of its right side; its fan needs an opening for the air; ${FROM_SHOP}` }),
  'adafruit-pct2075': usual('PCT2075 temperature sensor (Adafruit)', 'Sensors', 'thermometer climate LM75', 'adafruit-pct2075-temperature-sensor'),
  'adafruit-max31865': small({ label: 'MAX31865 amplifier for PT100 probes (Adafruit)', group: 'Sensors', words: 'RTD temperature thermometer oven PT1000', size: [1, 1.1], holes: back(0.8, 0.45), qt: false, high: 3, guide: 'adafruit-max31865-rtd-pt100-amplifier', note: `its terminal blocks are loose and about 10 high; ${FROM_SHOP}` }),

  // How it moves and which way it points.
  'adafruit-bno055': small({ label: 'BNO055 orientation sensor (Adafruit)', group: 'Sensors', words: 'IMU gyroscope accelerometer compass 9-DOF motion', size: [1, 0.8], holes: four(0.8, 0.6), guide: 'adafruit-bno055-absolute-orientation-sensor' }),
  'adafruit-bno085': small({ label: 'BNO085 orientation sensor (Adafruit)', group: 'Sensors', words: 'IMU gyroscope accelerometer compass 9-DOF motion BNO080', size: [1, 0.9], holes: four(0.8, 0.7), guide: 'adafruit-9-dof-orientation-imu-fusion-breakout-bno085' }),
  'adafruit-mpu6050': usual('MPU-6050 motion sensor (Adafruit)', 'Sensors', 'MPU6050 IMU gyroscope accelerometer 6-DOF', 'mpu6050-6-dof-accelerometer-and-gyro', 4, { note: 'the common blue GY-521 board is another board' }),
  'adafruit-lsm6dsox': usual('LSM6DSOX motion sensor (Adafruit)', 'Sensors', 'IMU gyroscope accelerometer 6-DOF ISM330DHCX', 'lsm6dsox-and-ism330dhc-6-dof-imu', 2),
  'adafruit-lis3dh': usual('LIS3DH accelerometer (Adafruit)', 'Sensors', 'motion tilt tap shake', 'adafruit-lis3dh-triple-axis-accelerometer-breakout'),
  'adafruit-adxl343': usual('ADXL343 accelerometer (Adafruit)', 'Sensors', 'motion tilt tap shake ADXL345', 'adxl343-breakout-learning-guide'),
  'adafruit-lis3mdl': usual('LIS3MDL compass sensor (Adafruit)', 'Sensors', 'magnetometer magnetic field', 'lis3mdl-triple-axis-magnetometer'),
  'adafruit-as5600': usual('AS5600 angle sensor for a magnet on a shaft (Adafruit)', 'Sensors', 'magnetic encoder rotary position hall', 'adafruit-as5600-magnetic-angle-sensor', 4, { note: 'its chip is in the middle of the board: put the magnet on the end of the shaft right above it, 0.5 to 3 away' }),

  // How far, how bright, which colour, how warm.
  'adafruit-vl53l0x': usual('VL53L0X distance sensor (Adafruit)', 'Sensors', 'time of flight ToF laser lidar range proximity', 'adafruit-vl53l0x-micro-lidar-distance-sensor-breakout'),
  'adafruit-vl53l1x': usual('VL53L1X distance sensor (Adafruit)', 'Sensors', 'time of flight ToF laser lidar range proximity 4 m', 'adafruit-vl53l1x'),
  'adafruit-apds9960': usual('APDS-9960 gesture, proximity and colour sensor (Adafruit)', 'Sensors', 'hand wave color light', 'adafruit-apds9960-breakout'),
  'adafruit-veml7700': usual('VEML7700 light sensor (Adafruit)', 'Sensors', 'lux ambient brightness', 'adafruit-veml7700'),
  'adafruit-tsl2591': usual('TSL2591 light sensor (Adafruit)', 'Sensors', 'lux ambient brightness', 'adafruit-tsl2591'),
  'adafruit-as7341': usual('AS7341 colour sensor (Adafruit)', 'Sensors', 'color spectrum light 10 channel', 'adafruit-as7341-10-channel-light-color-sensor-breakout'),
  'adafruit-ltr390': usual('LTR390 UV and light sensor (Adafruit)', 'Sensors', 'ultraviolet sun lux', 'adafruit-ltr390-uv-sensor'),
  'adafruit-amg8833': small({ label: 'AMG8833 thermal camera, 8 x 8 (Adafruit)', group: 'Sensors', words: 'infrared heat image Grid-EYE', size: [1, 1], holes: four(0.8, 0.8), high: 6, more: [{ from: 1.5, to: 6, box: [11.6, 8] }], guide: 'adafruit-amg8833-8x8-thermal-camera-sensor', guessed: 'the size and the place of the sensor on it', note: FROM_SHOP }),
  'adafruit-mlx90640': usual('MLX90640 thermal camera, 32 x 24 (Adafruit)', 'Sensors', 'infrared heat image', 'adafruit-mlx90640-ir-thermal-camera', 4, { high: 16, more: [{ from: 1.5, to: 16, round: 9.3 }], guessed: 'how wide its can is (9.3)', note: `drawn as the version that sees 55 degrees, whose can is the longest; ${FROM_SHOP}` }),
  'adafruit-mpr121': small({ label: 'MPR121 touch sensor, 12 keys (Adafruit)', group: 'Sensors', words: 'capacitive touch pads fruit piano', size: [1.3, 0.76], holes: [[-0.55, -0.28], [0.55, -0.28]], guide: 'adafruit-mpr121-12-key-capacitive-touch-sensor-breakout-tutorial' }),

  // Current, charge and power.
  'adafruit-ina219': small({ label: 'INA219 current and voltage sensor (Adafruit)', group: 'Sensors', words: 'power monitor ampere watt', size: [1, 0.8], holes: four(0.8, 0.6), guide: 'adafruit-ina219-current-sensor-breakout', note: 'its terminal block is loose and stands about 10 high when soldered on, in the middle of the back edge' }),
  'adafruit-ina228': small({ label: 'INA228 current and voltage sensor, 85 V (Adafruit)', group: 'Sensors', words: 'power monitor ampere watt', size: [1, 0.8], holes: back(0.8, 0.3), high: 10.1, more: [{ from: 1.5, to: 10.1, box: [10.5, 7], at: [0, 6.4] }], guide: 'adafruit-ina228-i2c-power-monitor', guessed: 'the size of its terminal block', note: FROM_SHOP }),
  'adafruit-ina260': small({ label: 'INA260 current and voltage sensor, 15 A (Adafruit)', group: 'Sensors', words: 'power monitor ampere watt', size: [0.9, 0.9], holes: back(0.7, 0.35), high: 2.7, qt: false, guide: 'adafruit-ina260-current-voltage-power-sensor-breakout', note: `its terminal block is loose; ${FROM_SHOP}` }),
  'adafruit-nau7802': small({ label: 'NAU7802 converter for load cells (Adafruit)', group: 'Sensors', words: 'scale weight strain gauge ADC 24 bit HX711', size: [1, 0.9], holes: four(0.8, 0.7), guide: 'adafruit-nau7802-24-bit-adc-stemma-qt-qwiic', note: 'its terminal block is loose' }),
  'adafruit-max17048': small({ label: 'MAX17048 battery gauge (Adafruit)', group: 'Power', words: 'LiPo fuel gauge charge level monitor', size: [1, 0.8], holes: [[-0.4, -0.3], [0.4, -0.3]], high: 7.2, more: [{ from: 1.5, to: 7.2, box: [15, 7.5], at: [0, 6] }], guide: 'adafruit-max17048-lipoly-liion-fuel-gauge-and-battery-monitor', guessed: 'the size and the place of its battery sockets', note: FROM_SHOP }),
  'adafruit-bq24074': small({ label: 'bq24074 USB and solar LiPo charger (Adafruit)', group: 'Power', words: 'lithium battery charging 1.5 A solar panel', size: [1.5, 1.3], holes: four(1.3, 1.1), qt: false, high: 7.6, more: [{ from: 1.5, to: 4.8, box: [7.4, 9], at: [-15.7, -6.5] }, { from: 1.5, to: 7.6, box: [7.5, 17], at: [15.2, 0] }], ports: [{ name: 'USB-C', edge: 'left', at: -6.5, wide: 9, high: 3.2 }], guide: 'adafruit-bq24074-universal-usb-dc-solar-charger-breakout', guessed: 'the place and the size of its sockets, and how high it is' }),
  'adafruit-powerboost-1000c': small({ label: 'PowerBoost 1000C, LiPo charger and 5 V supply (Adafruit)', group: 'Power', words: 'lithium battery charging boost converter power bank', size: [1.43, 0.9], holes: four(1.23, 0.7), qt: false, high: 10, more: [{ from: 1.5, to: 7, box: [8, 7], at: [-7.5, 7] }], guide: 'adafruit-powerboost-1000c-load-share-usb-charge-boost', guessed: 'that its holes are 0.1 inch from the left and right edges, and the place of its battery socket', note: 'its large USB socket is loose: soldered on at the right edge it stands 10 high and about 9 over the edge' }),
  'adafruit-powerboost-500c': small({ label: 'PowerBoost 500C, LiPo charger and 5 V supply (Adafruit)', group: 'Power', words: 'lithium battery charging boost converter power bank', size: [1.4, 0.85], holes: [[-0.6, -0.325], [-0.6, 0.325]], qt: false, high: 7, more: [{ from: 1.5, to: 7, box: [8, 7], at: [-5.9, -7] }], guide: 'adafruit-powerboost-500-plus-charger', note: `its large USB socket is loose: soldered on at the right edge it stands over the edge; ${FROM_SHOP}`, guessed: 'the size of its battery socket' }),
  'adafruit-powerboost-1000': small({ label: 'PowerBoost 1000 Basic, 5 V supply from a battery (Adafruit)', group: 'Power', words: 'boost converter LiPo', size: [1.15, 0.9], holes: [[-0.475, -0.35], [-0.475, 0.35]], qt: false, high: 7.5, more: [{ from: 1.5, to: 7.5, box: [7.5, 8], at: [-11, 0] }], guide: 'adafruit-powerboost-1000-basic', guessed: 'that its holes are 0.1 inch from the left edge, and the size of its battery socket', note: `its large USB socket is loose: soldered on at the right edge it stands over the edge; ${FROM_SHOP}` }),
  'adafruit-powerboost-500': small({ label: 'PowerBoost 500 Basic, 5 V supply from a battery (Adafruit)', group: 'Power', words: 'boost converter LiPo', size: [1.1, 0.85], holes: [[-0.45, -0.325], [-0.45, 0.325]], qt: false, high: 7, more: [{ from: 1.5, to: 7, box: [7.5, 8], at: [-10.2, 0] }], guide: 'adafruit-powerboost', guessed: 'the size of its battery socket', note: `its large USB socket is loose: soldered on at the right edge it stands over the edge; ${FROM_SHOP}` }),
  'adafruit-husb238': small({ label: 'USB-C power delivery trigger, HUSB238 (Adafruit)', group: 'Power', words: 'PD USB type C 5 V 9 V 12 V 15 V 20 V', size: [0.8, 0.93], holes: back(0.61, 0.355), qt: false, high: 4.9, more: [{ from: 1.5, to: 4.8, box: [9, 7.4], at: [0, 9.2] }], ports: [{ name: 'USB-C', edge: 'back', at: 0, wide: 9, high: 3.2 }], guide: 'adafruit-husb238-usb-type-c-power-delivery-breakout', guessed: 'the size of its socket and how far it stands over the edge (about 1)' }),

  // Motors and servos.
  'adafruit-drv8833': small({ label: 'DRV8833 motor driver, 2 motors (Adafruit)', group: 'Motor drivers', words: 'H-bridge DC motor stepper 1.2 A', size: [0.7, 1], holes: [[0.25, -0.4], [0.25, 0.4]], qt: false, high: 3, guide: 'adafruit-drv8833-dc-stepper-motor-driver-breakout-board', note: `its terminal blocks are loose and about 10 high; ${FROM_SHOP}` }),
  'adafruit-tb6612': small({ label: 'TB6612 motor driver, 2 motors (Adafruit)', group: 'Motor drivers', words: 'TB6612FNG H-bridge DC motor stepper 1.2 A', size: [0.75, 1.05], holes: [[0.275, -0.425], [0.275, 0.425]], qt: false, high: 3, guide: 'adafruit-tb6612-h-bridge-dc-stepper-motor-driver-breakout', note: `its terminal blocks are loose and about 10 high; ${FROM_SHOP}` }),
  'adafruit-drv8871': small({ label: 'DRV8871 motor driver, 1 motor, 3.6 A (Adafruit)', group: 'Motor drivers', words: 'H-bridge DC motor', size: [0.8, 0.95], holes: [[-0.3, -0.375], [0.3, -0.375]], qt: false, high: 11.6, more: [{ from: 1.5, to: 11.6, box: [17.8, 7.6], at: [0, 8.2] }], guide: 'adafruit-drv8871-brushed-dc-motor-driver-breakout', guessed: 'the size of its terminal blocks' }),
  'adafruit-a4988': small({ label: 'A4988 stepper driver (Adafruit)', group: 'Motor drivers', words: 'stepper motor driver NEMA 17 2 A', size: [1.05, 0.95], holes: [[-0.425, 0.375], [0.425, 0.375], [-0.425, -0.205], [0.425, -0.205]], qt: false, high: 10.3, more: [{ from: 1.5, to: 10.3, box: [15.5, 7], at: [0, 8] }], guide: 'adafruit-a4988-stepper-motor-driver-breakout-board', guessed: 'that its rear holes are 0.1 inch from the back edge, how high it is (as its TMC2209 sister), and the size of its terminal block' }),
  'adafruit-tmc2209': small({ label: 'TMC2209 quiet stepper driver (Adafruit)', group: 'Motor drivers', words: 'stepper motor driver NEMA 17 2 A silent', size: [1.05, 0.95], holes: [[-0.425, 0.375], [0.425, 0.375], [-0.425, -0.195], [0.425, -0.195]], qt: false, high: 10.3, more: [{ from: 1.5, to: 10.3, box: [15.5, 7], at: [0, 8] }], guide: 'adafruit-tmc2209-stepper-motor-driver-breakout-board', guessed: 'that its rear holes are 0.1 inch from the back edge, and the size of its terminal block', note: FROM_SHOP }),
  'adafruit-drv2605': usual('DRV2605L vibration motor driver (Adafruit)', 'Motor drivers', 'haptic buzz feedback', 'adafruit-drv2605-haptic-controller-breakout'),
  'adafruit-pca9685': small({ label: 'PCA9685 servo driver, 16 servos (Adafruit)', group: 'Motor drivers', words: 'PWM servo controller robot arm 16 channel', size: [2.45, 1], holes: four(2.2, 0.75), qt: false, high: 3, guide: '16-channel-pwm-servo-driver', guessed: 'how deep the board is (25.4) and how high it is without its pins', note: 'its pins and its terminal block are loose: with them and the plugs of servos, leave 25 above it' }),

  // Light drivers.
  'adafruit-tlc5947': small({ label: 'TLC5947 LED driver, 24 channels (Adafruit)', group: 'Lights', words: 'PWM dimmer', size: [2, 1], holes: four(1.8, 0.8), qt: false, high: 4, guide: 'tlc5947-tlc59711-pwm-led-driver-breakout', note: FROM_SHOP }),
  'adafruit-tlc59711': small({ label: 'TLC59711 LED driver, 12 channels (Adafruit)', group: 'Lights', words: 'PWM dimmer', size: [1.1, 0.9], holes: four(0.9, 0.7), qt: false, high: 3, guide: 'tlc5947-tlc59711-pwm-led-driver-breakout', note: FROM_SHOP }),

  // Sound.
  'adafruit-max98357': small({ label: 'MAX98357 I2S amplifier, 3 W (Adafruit)', group: 'Sound', words: 'speaker amp audio class D digital', size: [0.7, 0.75], holes: back(0.5, 0.275), qt: false, high: 3, guide: 'adafruit-max98357-i2s-class-d-mono-amp', note: `its terminal block for the speaker is loose and about 10 high; ${FROM_SHOP}` }),
  'adafruit-max98357-stereo': small({ label: 'Stereo I2S amplifier, 2 x 3 W (Adafruit)', group: 'Sound', words: 'MAX98357 speaker amp audio class D digital', size: [1, 0.75], holes: four(0.8, 0.55), qt: false, high: 11.8, more: [{ from: 1.5, to: 11.8, box: [14, 7], at: [0, 5.8] }], guide: 'adafruit-max98357-i2s-class-d-mono-amp', guessed: 'the size of its terminal block', note: FROM_SHOP }),
  'adafruit-pam8302': small({ label: 'PAM8302 amplifier, 2.5 W (Adafruit)', group: 'Sound', words: 'speaker amp audio class D mono volume', size: [0.95, 0.6], holes: [[0.375, -0.21], [0.375, 0.21]], qt: false, high: 2, guide: 'adafruit-pam8302-mono-2-5w-class-d-audio-amplifier', guessed: 'that its holes are 0.1 inch from the right edge', note: `its terminal block for the speaker is loose and about 10 high; ${FROM_SHOP}` }),
  'adafruit-tpa2016': small({ label: 'TPA2016 stereo amplifier, 2 x 2.8 W (Adafruit)', group: 'Sound', words: 'speaker amp audio class D', size: [0.85, 1.1], holes: [[0.325, -0.45], [0.325, 0.45]], qt: false, high: 3, guide: 'adafruit-tpa2016-2-8w-agc-stereo-audio-amplifier', guessed: 'how high it is', note: 'its terminal blocks for the speakers are loose and about 10 high' }),
  'adafruit-uda1334': small({ label: 'I2S stereo decoder with headphone jack, UDA1334A (Adafruit)', group: 'Sound', words: 'DAC audio line out 3.5 mm digital', size: [1.5, 1], holes: four(1.3, 0.8), qt: false, high: 7.1, more: [{ from: 1.5, to: 7.1, box: [14, 7], at: [12.05, 0] }], ports: [{ name: 'headphone jack', edge: 'right', at: 0, wide: 7, high: 5.5 }], guide: 'adafruit-i2s-stereo-decoder-uda1334a', guessed: 'the size of its jack', note: FROM_SHOP }),
  'adafruit-i2s-microphone': small({ label: 'I2S microphone, SPH0645 (Adafruit)', group: 'Sound', words: 'mic MEMS digital voice', size: [0.65, 0.5], holes: back(0.45, 0.15), qt: false, high: 1.8, guide: 'adafruit-i2s-mems-microphone-breakout', note: `it hears through a small hole in the board, near its middle, on the underside: put a hole of 2 or more there in the wall; ${FROM_SHOP}` }),

  // Clocks, converters, knobs, hubs and memory.
  'adafruit-ds3231': usual('DS3231 clock, STEMMA QT (Adafruit)', 'Add-on boards', 'real time clock RTC time date', 'adafruit-ds3231-precision-rtc-breakout', 2, { more: [{ from: -3.2, to: 0.1, box: [16, 13] }], guessed: 'the size of the battery holder under it', note: 'its coin cell (CR1220) is on the underside, 3.2 deep: posts of 5 or higher' }),
  'adafruit-ads1115': usual('ADS1115 analogue to digital converter (Adafruit)', 'Add-on boards', 'ADC analog 16 bit ADS1015 4 channel', 'adafruit-4-channel-adc-breakouts'),
  'adafruit-mcp4725': usual('MCP4725 digital to analogue converter (Adafruit)', 'Add-on boards', 'DAC analog 12 bit CV synth', 'mcp4725-12-bit-dac-tutorial'),
  'adafruit-mcp4728': usual('MCP4728 digital to analogue converter, 4 channels (Adafruit)', 'Add-on boards', 'DAC analog 12 bit CV synth', 'adafruit-mcp4728-i2c-quad-dac'),
  'adafruit-qt-hub': usual('STEMMA QT hub, 5 sockets (Adafruit)', 'Add-on boards', 'splitter cable', 'qwiik-stemma-qt-5-port-hub', 4, { qt: false, high: 6, guessed: 'the size of its row of sockets', more: [{ from: 1.5, to: 6, box: [25, 6] }], note: 'its five sockets look up' }),
  'adafruit-tca9548a': small({ label: 'TCA9548A I2C multiplexer (Adafruit)', group: 'Add-on boards', words: 'mux expander 8 channel', size: [0.7, 1.2], holes: [[0, -0.5], [0, 0.5]], qt: false, high: 2.7, guide: 'adafruit-tca9548a-1-to-8-i2c-multiplexer-breakout', note: FROM_SHOP }),
  'adafruit-mcp23017': small({ label: 'MCP23017 expander, 16 more pins (Adafruit)', group: 'Add-on boards', words: 'GPIO buttons I/O port', size: [1.7, 0.7], holes: four(1.5, 0.5), guide: 'adafruit-mcp23017-i2c-gpio-expander' }),
  'adafruit-aw9523': small({ label: 'AW9523 expander and LED driver, 16 pins (Adafruit)', group: 'Add-on boards', words: 'GPIO buttons I/O port', size: [1.5, 0.7], holes: four(1.3, 0.5), guide: 'adafruit-aw9523-gpio-expander-and-led-driver' }),
  'adafruit-microsd': small({ label: 'microSD card board, 5 V (Adafruit)', group: 'Add-on boards', words: 'memory card reader SD storage', size: [1.25, 1], holes: [[-0.525, -0.4], [0.275, -0.4], [0.275, 0.4], [-0.525, 0.4]], qt: false, high: 3.75, more: [{ from: 1.5, to: 3.75, box: [15, 14.5], at: [-8, 0] }], ports: [{ name: 'microSD card', edge: 'left', at: 0, wide: 12, high: 1.5 }], guide: 'adafruit-micro-sd-breakout-board-card-tutorial', guessed: 'the size of its card holder' }),
  'adafruit-microsd-3v': small({ label: 'microSD card board, 3 V SPI or SDIO (Adafruit)', group: 'Add-on boards', words: 'memory card reader SD storage', size: [1, 0.9], holes: back(0.8, 0.35), qt: false, high: 3.5, more: [{ from: 1.5, to: 3.5, box: [14, 15], at: [0, 3.5] }], ports: [{ name: 'microSD card', edge: 'back', at: 0, wide: 12, high: 1.5 }], guide: 'adafruit-microsd-spi-sdio', guessed: 'the size of its card holder' }),
  'adafruit-ft232h': small({ label: 'FT232H, USB to pins (Adafruit)', group: 'Add-on boards', words: 'FTDI USB serial SPI I2C GPIO adapter', size: [1.5, 0.9], holes: four(1.3, 0.7), qt: false, high: 4.8, more: [{ from: 1.5, to: 4.8, box: [7.4, 9], at: [-15.7, 0] }], ports: [{ name: 'USB-C', edge: 'left', at: 0, wide: 9, high: 3.2 }], guide: 'adafruit-ft232h-breakout', guessed: 'the size and the place of its USB socket, and how high it is' }),
  'adafruit-arcade-button-qt': small({ label: 'Board for 4 lit arcade buttons (Adafruit)', group: 'Controls', words: 'arcade button driver LED game', size: [3, 0.85], holes: four(1.5, 0.65), high: 13, more: [{ from: 1.5, to: 13, box: [66, 7], at: [0, 0] }], guide: 'adafruit-led-arcade-button-qt', guessed: 'that its holes are 0.65 inch apart from front to back, and the size of its button sockets, drawn as one block', note: FROM_SHOP }),

  // Radio and place.
  'adafruit-rfm69': small({ label: 'RFM69HCW radio board (Adafruit)', group: 'Add-on boards', words: '433 868 915 MHz wireless transceiver', size: [1, 1.15], holes: [], qt: false, high: 4, guide: 'adafruit-rfm69hcw-and-rfm96-rfm95-rfm98-lora-packet-padio-breakouts', note: `it has no screw holes: it is held by its pins, or by walls round it; ${FROM_SHOP}` }),
  'adafruit-rfm95': small({ label: 'RFM95W LoRa radio board (Adafruit)', group: 'Add-on boards', words: 'long range 433 868 915 MHz wireless transceiver SX1276', size: [1, 1.15], holes: [], qt: false, high: 4, guide: 'adafruit-rfm69hcw-and-rfm96-rfm95-rfm98-lora-packet-padio-breakouts', note: `it has no screw holes: it is held by its pins, or by walls round it; ${FROM_SHOP}` }),
  'adafruit-mini-gps': small({ label: 'Mini GPS, PA1010D (Adafruit)', group: 'Sensors', words: 'GNSS satellite position location navigation', size: [1, 1], holes: four(0.8, 0.8), high: 8.2, more: [{ from: 1.5, to: 8.2, box: [10, 10] }], guide: 'adafruit-mini-gps-pa1010d-module', guessed: 'the size of its aerial', note: `its aerial looks up to the sky, with no metal over it; ${FROM_SHOP}` }),
  'adafruit-ultimate-gps': small({ label: 'Ultimate GPS (Adafruit)', group: 'Sensors', words: 'GNSS satellite position location navigation PA1616S', size: [1, 1.34], holes: back(0.8, 0.57), qt: false, high: 6.5, more: [{ from: 1.5, to: 6.5, box: [16, 16], at: [-0.5, 0.5] }], guide: 'adafruit-ultimate-gps', guessed: 'the size of its aerial and how high it is', note: 'its aerial looks up to the sky, with no metal over it; a holder for a coin cell can be soldered to its back' }),
  'adafruit-ultimate-gps-usb': small({ label: 'Ultimate GPS with USB-C (Adafruit)', group: 'Sensors', words: 'GNSS satellite position location navigation', size: [1.56, 1], holes: four(1.35, 0.8), qt: false, high: 10.8, more: [{ from: 1.5, to: 7, box: [16, 16], at: [3, 0] }, { from: 1.5, to: 4.8, box: [7.4, 9], at: [-16.5, 0] }, { from: -3.8, to: 0.1, box: [18, 13], at: [3, 0] }], ports: [{ name: 'USB-C', edge: 'left', at: 0, wide: 9, high: 3.2 }], guide: 'adafruit-ultimate-gps', guessed: 'how its 10.8 of height is shared between the aerial above and the battery holder below, and the size of both', note: 'its aerial looks up to the sky, with no metal over it; a battery holder is on the underside: posts of 5 or higher' }),
};
