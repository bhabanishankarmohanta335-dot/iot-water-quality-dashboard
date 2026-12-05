#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <OneWire.h>
#include <DallasTemperature.h>

// ==================================================
// 1. WIFI AND DASHBOARD SETTINGS
// ==================================================

const char* WIFI_SSID = "Dj";
const char* WIFI_PASSWORD = "11111111";

// Live Public Cloud URL (works from any Wi-Fi network):
const char* SERVER_URL = "https://iot-water-quality-dashboard-475f.onrender.com/api/sensor-data";
// Local LAN fallback (uncomment if running locally only):
// const char* SERVER_URL = "http://192.168.113.172:5000/api/sensor-data";

// ==================================================
// 2. SENSOR ENABLE SETTINGS
// ==================================================

const bool ENABLE_PH = true;
const bool ENABLE_TURBIDITY = true;
const bool ENABLE_TEMP = true;

// ==================================================
// 3. PIN DEFINITIONS
// ==================================================

#define PH_PIN        34
#define TURBIDITY_PIN 35
#define TEMP_PIN       4

#define I2C_SDA       21
#define I2C_SCL       22

// ==================================================
// 4. LCD AND TEMPERATURE OBJECTS
// ==================================================

LiquidCrystal_I2C lcd(0x27, 16, 2);

OneWire oneWire(TEMP_PIN);
DallasTemperature sensors(&oneWire);

// ==================================================
// 5. NEW PH CALIBRATION
// ==================================================

float calibration_value = 21.34 - 1.5;

int phBuffer[10];
int phTemp;

float ph_act;

// ==================================================
// 6. NEW TURBIDITY CALIBRATION
// ==================================================

const float V_0_NTU = 1.56615;
const float V_17_NTU = 1.55240;

const float NTU_0 = 0.0;
const float NTU_17 = 17.0;

// ==================================================
// 7. PH SENSOR READING
// ==================================================

float readPH(float &voltage, float &adcValue) {

  // Take 10 readings quickly (50 ms total)
  for (int i = 0; i < 10; i++) {
    phBuffer[i] = analogRead(PH_PIN);
    delay(5);
  }

  // Bubble sort
  for (int i = 0; i < 9; i++) {
    for (int j = i + 1; j < 10; j++) {
      if (phBuffer[i] > phBuffer[j]) {
        phTemp = phBuffer[i];
        phBuffer[i] = phBuffer[j];
        phBuffer[j] = phTemp;
      }
    }
  }

  // Average middle six readings
  unsigned long avgval = 0;
  for (int i = 2; i < 8; i++) {
    avgval += phBuffer[i];
  }

  adcValue = avgval / 6.0;

  // Convert ADC to voltage
  voltage = adcValue * 3.3 / 4095.0;

  // New pH calibration equation
  ph_act = -5.70 * voltage + calibration_value;

  return ph_act;
}

// ==================================================
// 8. TURBIDITY VOLTAGE READING
// ==================================================

float readTurbidityVoltage() {
  long total = 0;

  // 25 averaged samples (100 ms total instead of 1000 ms)
  for (int i = 0; i < 25; i++) {
    total += analogReadMilliVolts(TURBIDITY_PIN);
    delay(4);
  }

  float voltage = (total / 25.0) / 1000.0;

  return voltage;
}

// ==================================================
// 9. TURBIDITY CALCULATION
// ==================================================

float calculateTurbidity(float voltage) {
  float ntu =
    NTU_0 +
    (voltage - V_0_NTU) *
    (NTU_17 - NTU_0) /
    (V_17_NTU - V_0_NTU);

  return ntu;
}

// ==================================================
// 10. TURBIDITY CALIBRATION RANGE CHECK
// ==================================================

bool isTurbidityInRange(float voltage) {
  return (
    voltage <= V_0_NTU &&
    voltage >= V_17_NTU
  );
}

// ==================================================
// 11. LCD DISPLAY
// ==================================================

void updateLCD(
  bool phConn,
  float ph,
  bool turbConn,
  bool turbCalibrated,
  float turb,
  bool tempConn,
  float temp,
  bool webSuccess
) {

  static unsigned long lastSwitch = 0;
  static bool screen = false;

  if (millis() - lastSwitch >= 3000) {
    screen = !screen;
    lastSwitch = millis();
    lcd.clear();
  }

  if (!screen) {
    // First line: pH
    lcd.setCursor(0, 0);
    if (phConn) {
      lcd.print("pH:");
      lcd.print(ph, 2);
    } else {
      lcd.print("pH:--");
    }

    // Second line: Turbidity
    lcd.setCursor(0, 1);
    if (!turbConn) {
      lcd.print("Tu:DISCONNECTED");
    } else if (turbCalibrated) {
      lcd.print("Tu:");
      lcd.print(turb, 1);
      lcd.print(" NTU");
    } else {
      lcd.print("Tu:OUT OF RANGE");
    }

  } else {
    // First line: Temperature
    lcd.setCursor(0, 0);
    if (tempConn) {
      lcd.print("Temp:");
      lcd.print(temp, 1);
      lcd.write((uint8_t)223);
      lcd.print("C");
    } else {
      lcd.print("Temp:--");
    }

    // Second line: Dashboard
    lcd.setCursor(0, 1);
    if (webSuccess) {
      lcd.print("Web: Connected");
    } else {
      lcd.print("Web: Error");
    }
  }
}

// ==================================================
// 12. WIFI CONNECTION
// ==================================================

void connectWiFi() {
  Serial.print("\n[WiFi] Connecting to: ");
  Serial.println(WIFI_SSID);

  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("Connecting WiFi");

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 25) {
    delay(500);
    Serial.print(".");
    attempts++;
  }

  lcd.clear();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n[WiFi] Connected!");
    Serial.print("ESP32 IP: ");
    Serial.println(WiFi.localIP());

    lcd.setCursor(0, 0);
    lcd.print("WiFi Connected!");
    delay(1500);

  } else {
    Serial.println("\n[WiFi] Connection Failed!");
    lcd.setCursor(0, 0);
    lcd.print("WiFi Failed");
    delay(1500);
  }

  lcd.clear();
}

// ==================================================
// 13. WAKE CLOUD SERVER & SEND DATA TO DASHBOARD
// ==================================================

void wakeCloudServer() {
  if (WiFi.status() != WL_CONNECTED) return;

  Serial.println("[HTTP] Waking Render server (up to 25s if sleeping)...");
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("Waking Cloud...");

  WiFiClientSecure wakeClient;
  HTTPClient wakeHttp;
  if (String(SERVER_URL).startsWith("https://")) {
    wakeClient.setInsecure();
    wakeHttp.begin(wakeClient, "https://iot-water-quality-dashboard-475f.onrender.com/health");
  } else {
    wakeHttp.begin(SERVER_URL);
  }
  wakeHttp.setTimeout(25000);
  int code = wakeHttp.GET();
  Serial.printf("[HTTP] Wakeup Status: %d\n", code);
  wakeHttp.end();
  lcd.clear();
}

bool sendData(
  bool phConnected,
  float ph,
  bool turbConnected,
  bool turbCalibrated,
  float turbidity,
  bool tempConnected,
  float temperature
) {
  static int consecutiveFailures = 0;

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[HTTP] WiFi Disconnected!");
    return false;
  }

  WiFiClientSecure client;
  HTTPClient req;
  req.setReuse(false); // Avoid stale TLS socket hangs behind Cloudflare/Render proxy
  req.setTimeout(15000); // 15s timeout to tolerate mobile hotspot + cloud cold-start latency

  if (String(SERVER_URL).startsWith("https://")) {
    client.setInsecure(); // Allow HTTPS cloud endpoint without hardcoded root CA
    req.begin(client, SERVER_URL);
  } else {
    req.begin(SERVER_URL);
  }
  req.addHeader("Content-Type", "application/json");

  String json = "{";

  // pH
  if (phConnected) {
    json += "\"ph\":" + String(ph, 2) + ",";
  } else {
    json += "\"ph\":null,";
  }

  // Turbidity
  if (turbConnected && turbCalibrated) {
    json += "\"turbidity\":" + String(turbidity, 2) + ",";
  } else {
    json += "\"turbidity\":null,";
  }

  // Temperature
  if (tempConnected) {
    json += "\"temperature\":" + String(temperature, 1);
  } else {
    json += "\"temperature\":null";
  }

  json += "}";

  Serial.println("\n[HTTP] Dashboard Payload:");
  Serial.println(json);

  int response = req.POST(json);
  bool success = (response >= 200 && response < 300);

  Serial.printf("[HTTP] Response Code: %d\n", response);

  if (response > 0) {
    Serial.print("[HTTP] Server Response: ");
    Serial.println(req.getString());
  } else {
    Serial.printf("[HTTP] Error: %s\n", req.errorToString(response).c_str());
  }

  req.end();

  if (success) {
    consecutiveFailures = 0;
  } else {
    consecutiveFailures++;
    if (consecutiveFailures >= 3) {
      Serial.println("[WiFi] 3 consecutive HTTP failures. Reconnecting WiFi...");
      consecutiveFailures = 0;
      WiFi.disconnect();
      delay(300);
      connectWiFi();
    }
  }

  return success;
}

// ==================================================
// 14. SETUP
// ==================================================

void setup() {
  Serial.begin(115200);
  delay(1000);

  // I2C initialization
  Wire.begin(I2C_SDA, I2C_SCL);

  // LCD initialization
  lcd.init();
  lcd.backlight();
  lcd.clear();

  lcd.setCursor(0, 0);
  lcd.print("IoT Water System");
  lcd.setCursor(0, 1);
  lcd.print("Booting Node...");
  delay(1500);

  // ADC configuration
  analogReadResolution(12);
  analogSetPinAttenuation(PH_PIN, ADC_11db);
  analogSetPinAttenuation(TURBIDITY_PIN, ADC_11db);

  // Temperature initialization (non-blocking async conversion = 0 ms wait in loop)
  pinMode(TEMP_PIN, INPUT_PULLUP);
  sensors.begin();
  sensors.setWaitForConversion(false);
  sensors.requestTemperatures();

  Serial.println("\n====================================");
  Serial.println("IoT WATER QUALITY MONITORING SYSTEM");
  Serial.println("====================================");
  Serial.println("pH calibration: NEW");
  Serial.println("Turbidity calibration: TWO POINT");
  Serial.println("TDS: NOT USED");
  Serial.print("DS18B20 detected: ");
  Serial.println(sensors.getDeviceCount());

  connectWiFi();
  wakeCloudServer();
}

// ==================================================
// 15. MAIN LOOP
// ==================================================

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi();
  }

  // --------------------------------
  // 1. READ PH SENSOR
  // --------------------------------
  float phVoltage = 0.0;
  float phADC = 0.0;
  float ph = 0.0;
  bool phConnected = false;

  if (ENABLE_PH) {
    ph = readPH(phVoltage, phADC);
    phConnected = (phVoltage >= 0.20 && phVoltage <= 3.25);
  }

  // --------------------------------
  // 2. READ TURBIDITY SENSOR
  // --------------------------------
  float turbVoltage = 0.0;
  float turbidity = 0.0;
  bool turbConnected = false;
  bool turbCalibrated = false;

  if (ENABLE_TURBIDITY) {
    turbVoltage = readTurbidityVoltage();
    // Preliminary electrical signal detection
    turbConnected = (turbVoltage >= 0.10 && turbVoltage <= 3.25);

    // Check experimental calibration range
    if (turbConnected) {
      turbCalibrated = isTurbidityInRange(turbVoltage);
      if (turbCalibrated) {
        turbidity = calculateTurbidity(turbVoltage);
      }
    }
  }

  // --------------------------------
  // 3. READ DS18B20 TEMPERATURE (Async non-blocking)
  // --------------------------------
  float temperature = DEVICE_DISCONNECTED_C;
  bool tempConnected = false;

  if (ENABLE_TEMP) {
    temperature = sensors.getTempCByIndex(0);
    // Start next temperature conversion in background right away
    sensors.requestTemperatures();
    tempConnected = (temperature != DEVICE_DISCONNECTED_C && temperature >= -55.0 && temperature <= 125.0);
  }

  // --------------------------------
  // 4. SERIAL MONITOR OUTPUT
  // --------------------------------
  Serial.println("\n------ WATER QUALITY RESULTS ------");

  // pH result
  if (phConnected) {
    Serial.print("ADC Value: ");
    Serial.print(phADC);
    Serial.print(" | Voltage: ");
    Serial.print(phVoltage, 3);
    Serial.print(" V | pH Value: ");
    Serial.println(ph, 2);
  } else {
    Serial.println("pH: NOT CONNECTED");
  }

  // Turbidity result
  if (turbConnected) {
    Serial.print("Turbidity Sensor Voltage: ");
    Serial.print(turbVoltage, 4);
    Serial.println(" V");

    if (turbCalibrated) {
      Serial.print("TURBIDITY = ");
      Serial.print(turbidity, 2);
      Serial.println(" NTU");
    } else {
      Serial.println("TURBIDITY: OUTSIDE CALIBRATED RANGE!");
    }
  } else {
    Serial.println("TURBIDITY: NOT CONNECTED");
  }

  // Temperature result
  if (tempConnected) {
    Serial.print("TEMPERATURE = ");
    Serial.print(temperature, 2);
    Serial.println(" C");
  } else {
    Serial.println("TEMPERATURE: NOT CONNECTED");
  }

  Serial.println("-----------------------------------");

  // --------------------------------
  // 5. UPDATE LCD IMMEDIATELY & SEND DATA TO WEB DASHBOARD
  // --------------------------------
  static bool lastWebSuccess = false;
  updateLCD(
    phConnected,
    ph,
    turbConnected,
    turbCalibrated,
    turbidity,
    tempConnected,
    temperature,
    lastWebSuccess
  );

  lastWebSuccess = sendData(
    phConnected,
    ph,
    turbConnected,
    turbCalibrated,
    turbidity,
    tempConnected,
    temperature
  );

  delay(850); // ~1-second total telemetry cycle including sampling + keep-alive POST
}
