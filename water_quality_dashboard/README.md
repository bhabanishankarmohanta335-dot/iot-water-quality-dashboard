# IoT-Based Low-Cost Water Quality Monitoring System – Live Web Dashboard

A complete, modern, responsive IoT water quality monitoring system engineered with **Python Flask**, **HTML5**, **CSS3**, **JavaScript**, and **Chart.js**. The dashboard receives live sensor telemetry packets from an **ESP32 microcontroller** over Wi-Fi via HTTP POST and renders real-time readings, dynamic trend graphs, parameter evaluations, and historical data logs.

---

## Table of Contents
1. [Project Overview](#project-overview)
2. [Monitored Parameters & Indicative Benchmarks](#monitored-parameters--indicative-benchmarks)
3. [Important Scientific & Regulatory Notice](#important-scientific--regulatory-notice)
4. [System Architecture & Data Flow](#system-architecture--data-flow)
5. [Hardware Requirements & Pinout](#hardware-requirements--pinout)
6. [Project Directory Structure](#project-directory-structure)
7. [Installation & Setup Guide](#installation--setup-guide)
   - [Running in VS Code](#running-in-vs-code)
   - [Running in PyCharm](#running-in-pycharm)
   - [Running via Terminal / PowerShell](#running-via-terminal--powershell)
8. [ESP32 Configuration & Firmware Upload](#esp32-configuration--firmware-upload)
9. [Testing Without Physical Hardware (Preview & Simulation)](#testing-without-physical-hardware-preview--simulation)
10. [REST API Documentation](#rest-api-documentation)
11. [Troubleshooting Guide](#troubleshooting-guide)

---

## 1. Project Overview

This engineering project implements an end-to-end IoT monitoring solution designed to provide continuous, real-time surveillance of aquatic physical parameters. 

### Key Capabilities:
- **Real-Time Telemetry Ingestion:** Accepts JSON HTTP POST packets from ESP32 (`/api/sensor-data`).
- **Low-Latency Live Dashboard:** Auto-refreshes every 2 seconds displaying instant numerical readings and units.
- **Microcontroller Online/Offline Detection:** Tracks hardware heartbeat; flags offline state when packets cease for > 8 seconds.
- **Three Separate Rolling Visualizations:** Dedicated Chart.js graphs for pH, turbidity, and temperature (maintaining the latest 50 readings).
- **Persistent SQLite Storage:** Records telemetry records with timestamps and status assessments into `water_quality.db`.
- **Historical Telemetry Log & CSV Export:** Download data logs as CSV spreadsheet attachments.
- **Interactive Controls:** Pause/Resume live monitoring and Reset History with modal confirmation.
- **Sample Preview Mode:** Built-in simulation toggle to test the full dashboard without physical hardware attached.

---

## 2. Monitored Parameters & Indicative Benchmarks

The dashboard monitors three core physical indicators:

| Parameter | Unit | Baseline Screening Range | Permissible Benchmark | Reference Standard |
| :--- | :---: | :---: | :---: | :--- |
| **pH** | pH scale | **6.5 – 8.5** (Optimal) | 6.0 – 9.0 (Permissible) | WHO Guidelines / BIS IS 10500:2012 |
| **Turbidity** | NTU | **< 1.0 NTU** (Desirable) | **≤ 5.0 NTU** (Permissible) | WHO Guidelines / BIS IS 10500:2012 |
| **Temperature** | °C | **20.0°C – 30.0°C** | 15.0°C – 35.0°C | Ambient Potable Water Range |

*All thresholds in the backend are configurable via `/api/thresholds`.*

---

## 3. Important Scientific & Regulatory Notice

> [!WARNING]
> **CRITICAL DISCLAIMER FOR ENGINEERING DEMONSTRATIONS & RESEARCH:**
> 
> The thresholds configured in this system are **indicative reference guidelines** based on standard drinking water specifications (e.g. WHO and Bureau of Indian Standards BIS IS 10500:2012). 
>
> **Do NOT declare or certify that water is safe for drinking based solely on pH, turbidity, and temperature.**
> 
> A comprehensive potability certification requires certified laboratory testing for:
> 1. **Microbiological Pathogens:** *Escherichia coli*, fecal coliforms, and protozoan cysts.
> 2. **Toxic Heavy Metals:** Lead ($Pb$), Arsenic ($As$), Mercury ($Hg$), Cadmium ($Cd$), and Chromium ($Cr$).
> 3. **Chemical Pollutants:** Pesticides, nitrates, fluorides, residual chlorine, and Total Dissolved Solids (TDS).

---

## 4. System Architecture & Data Flow

```mermaid
flowchart LR
    A["ESP32 Microcontroller Node"] -->|"1. Reads Sensors"| S["pH + Turbidity + DS18B20 Sensors"]
    S -->|"2. Analog/Digital Voltages"| A
    A -->|"3. JSON HTTP POST (Every 2s)\nPOST /api/sensor-data"| B["Python Flask Web Server\n(Port 5000)"]
    B -->|"4. Persistent Storage"| DB[("SQLite Database\nwater_quality.db")]
    B -->|"5. GET /api/latest (Every 2s)"| UI["Web Dashboard\n(HTML5 / CSS3 / JS / Chart.js)"]
    UI -->|"6. Real-Time Telemetry & Line Charts"| User["User Browser"]
```

---

## 5. Hardware Requirements & Pinout

### Components:
1. **ESP32 DevKit V1** (30-pin or 36-pin Wi-Fi Node)
2. **Analog pH Sensor Kit** (E-201-C probe + signal conditioning board)
3. **Turbidity Sensor Module** (TS-300B / SEN0189 photodiode module)
4. **DS18B20 Waterproof Temperature Sensor** (OneWire probe)
5. **$4.7\text{ k}\Omega$ Resistor** (OneWire pull-up resistor)
6. Breadboard and Jumper Wires
7. 5V / 2A Micro-USB Power Supply

### Recommended ESP32 Wiring:

| Sensor Module | ESP32 Pin | Type | Notes |
| :--- | :--- | :--- | :--- |
| **Analog pH Probe** | **GPIO 34** | ADC1_CH6 | Analog Input (0 – 3.3V) |
| **Turbidity Sensor** | **GPIO 35** | ADC1_CH7 | Analog photodiode voltage |
| **DS18B20 Temp Data** | **GPIO 4** | Digital GPIO | Requires $4.7\text{ k}\Omega$ resistor between GPIO 4 and 3.3V |
| **Power (VCC)** | **VIN / 3V3** | Power | Connect to 5V (VIN) or 3.3V as specified by module |
| **Ground (GND)** | **GND** | Ground | **Shared common ground is mandatory** |

---

## 6. Project Directory Structure

```
water_quality_dashboard/
│
├── app.py                     # Flask backend with REST API & SQLite integration
├── requirements.txt           # Python dependencies (Flask, flask-cors)
├── simulate_esp32.py          # ESP32 hardware simulator for testing without board
│
├── templates/
│   └── index.html             # Responsive HTML5 dashboard structure & modals
│
├── static/
│   ├── style.css              # Modern oceanic blue-and-white CSS stylesheet
│   └── script.js              # JavaScript controller (Chart.js, polling, controls)
│
├── esp32_firmware/
│   └── esp32_water_monitor.ino # Ready-to-flash Arduino C++ firmware for ESP32
│
└── README.md                  # Comprehensive documentation and setup guide
```

---

## 7. Installation & Setup Guide

### Prerequisites:
- Python 3.8, 3.9, 3.10, 3.11, or 3.12 installed.
- Arduino IDE (if flashing ESP32 hardware).

### Step 1: Clone or Navigate to the Project Folder
```powershell
cd "c:\Users\bhaba\OneDrive\Desktop\Project Website\water_quality_dashboard"
```

### Step 2: Install Required Dependencies
Run:
```powershell
pip install -r requirements.txt
```

---

### Running in VS Code
1. Open Visual Studio Code.
2. Select **File > Open Folder...** and select `water_quality_dashboard`.
3. Open a new terminal inside VS Code (**Terminal > New Terminal** or `` Ctrl+` ``).
4. Run the backend:
   ```powershell
   python app.py
   ```
5. Open your web browser and go to:
   **`http://localhost:5000`** or **`http://127.0.0.1:5000`**

---

### Running in PyCharm
1. Open PyCharm and select **Open**, selecting the `water_quality_dashboard` directory.
2. Ensure your Python Interpreter is configured under **Settings > Project > Python Interpreter**.
3. Right-click on `app.py` in the Project Explorer and click **Run 'app'**.
4. In the PyCharm Run window, click the URL `http://127.0.0.1:5000` to launch the dashboard.

---

### Running via Terminal / PowerShell
```powershell
python app.py
```
Output:
```
======================================================================
 IoT-Based Low-Cost Water Quality Monitoring System - Web Dashboard 
======================================================================
 * Server running on: http://127.0.0.1:5000
 * ESP32 Wi-Fi Ingestion URL: http://192.168.1.xxx:5000/api/sensor-data
 * Dashboard Status Polling: http://127.0.0.1:5000/api/latest
======================================================================
```

---

## 8. ESP32 Configuration & Firmware Upload

1. Ensure your computer running Flask and your ESP32 are connected to the **same Wi-Fi network**.
2. Determine your computer's local IP address:
   - On the web dashboard, click **"ESP32 Wi-Fi Setup"** in the top toolbar. It displays the detected LAN endpoint automatically!
   - Or open Command Prompt and run `ipconfig`, noting the **IPv4 Address** (e.g. `192.168.1.100`).
3. Open `esp32_firmware/esp32_water_monitor.ino` in Arduino IDE.
4. Install required libraries via **Sketch > Include Library > Manage Libraries...**:
   - `OneWire` (by Jim Studt, Paul Stoffregen)
   - `DallasTemperature` (by Miles Burton)
5. Configure lines 34–40 in `esp32_water_monitor.ino`:
   ```cpp
   const char* WIFI_SSID     = "Your_WiFi_Name";
   const char* WIFI_PASSWORD = "Your_WiFi_Password";
   const char* SERVER_IP   = "192.168.1.100";  // Set to your computer's local IP
   const int   SERVER_PORT = 5000;
   ```
6. Select Board **ESP32 Dev Module** and the correct COM Port.
7. Click **Upload**.
8. Open the Serial Monitor at **115200 baud**. Once Wi-Fi connects, it will print:
   ```
   [WiFi] Connected! IP Address: 192.168.1.120
   [Sensors] pH: 7.35 | Turbidity: 1.12 NTU | Temp: 24.8 °C
   [HTTP] POST Success: 201 | Server Response: {"status":"success"...}
   ```
9. Watch your browser dashboard instantly switch from **OFFLINE** to **ONLINE (Pulsing Green)** and chart the live data!

---

## 9. Testing Without Physical Hardware (Preview & Simulation)

You have two simple ways to demonstrate and test the application without physical hardware:

### Method A: Preview Mode (Built-in Web Toggle)
- Open the dashboard at `http://localhost:5000`.
- In the toolbar, click **"Toggle Preview Mode"**.
- The dashboard will enter **PREVIEW MODE**, displaying clearly marked sample data with rolling line charts.
- To exit, click the button again or click **"Exit Preview Mode"** on the yellow warning banner.

### Method B: ESP32 Hardware Simulator Script (`simulate_esp32.py`)
- Keep `python app.py` running in one terminal.
- Open a second terminal window and run:
  ```powershell
  python simulate_esp32.py
  ```
- This script transmits real HTTP POST requests every 2 seconds to `http://127.0.0.1:5000/api/sensor-data`, simulating an active hardware board with realistic sensor variations!

---

## 10. REST API Documentation

### 1. Ingest Sensor Telemetry
- **Endpoint:** `POST /api/sensor-data`
- **Headers:** `Content-Type: application/json`
- **Request Body:**
  ```json
  {
    "ph": 7.00,
    "turbidity": 1.20,
    "temperature": 26.5
  }
  ```
- **Response (201 Created):**
  ```json
  {
    "status": "success",
    "message": "Telemetry reading stored successfully",
    "data": {
      "id": 1,
      "timestamp": "2026-11-19 12:00:00",
      "ph": 7.00,
      "turbidity": 1.20,
      "temperature": 26.5,
      "overall_status": "Optimal (Within Benchmarks)"
    }
  }
  ```

### 2. Fetch Latest Telemetry
- **Endpoint:** `GET /api/latest`
- **Response (200 OK):**
  ```json
  {
    "status": "success",
    "esp32_status": "Online",
    "is_online": true,
    "last_received_time": "2026-11-19 12:00:00",
    "seconds_ago": 1.2,
    "preview_mode": false,
    "latest": {
      "ph": 7.00,
      "turbidity": 1.20,
      "temperature": 26.5,
      "ph_status": "Optimal",
      "turbidity_status": "Acceptable",
      "temperature_status": "Optimal",
      "overall_status": "Optimal (Within Benchmarks)"
    }
  }
  ```

### 3. Fetch Historical Data
- **Endpoint:** `GET /api/history?limit=50`
- **Response (200 OK):** Returns chronological list of up to 50 records for graph rendering.

### 4. Download CSV Export
- **Endpoint:** `GET /api/export-csv`
- **Response (200 OK):** Downloads `water_quality_telemetry_<timestamp>.csv` containing all logged historical records.

### 5. Reset Historical Database
- **Endpoint:** `POST /api/reset-history`
- **Response (200 OK):** Purges records from `readings` table and resets counters.

---

## 11. Troubleshooting Guide

| Issue | Root Cause | Solution |
| :--- | :--- | :--- |
| **ESP32 shows `HTTP POST Failed (-1)`** | ESP32 cannot reach the computer's IP address. | 1. Ensure ESP32 and PC are on the same Wi-Fi network.<br>2. Check if Windows Firewall is blocking Port 5000. Add an Inbound Rule for Port 5000 or allow Python through firewall.<br>3. Verify the IP in `SERVER_IP` matches your computer's current IP. |
| **ESP32 prints `WiFi Connection Timeout`** | Incorrect Wi-Fi SSID / password or 5GHz network. | ESP32 only supports **2.4GHz Wi-Fi**. Connect to the 2.4GHz band of your router. |
| **Temperature reads `-127.0°C`** | DS18B20 OneWire sensor disconnected. | Check wiring on GPIO 4 and verify that the $4.7\text{ k}\Omega$ pull-up resistor is installed between GPIO 4 and 3.3V. |
| **pH value reads constantly `7.00` or `14.00`** | Sensor unconnected or uncalibrated. | Connect pH probe BNC connector; immerse in pH 7.0 buffer solution and calibrate `PH_NEUTRAL_VOLTAGE` in firmware. |
| **Dashboard says "Telemetry Offline"** | No POST packet received within 8s. | Check that either the ESP32 is powered and transmitting, or run `simulate_esp32.py`. |

---

## License & Academic Attribution
Developed as an open-source engineering reference implementation for **IoT-Based Low-Cost Water Quality Monitoring Systems**. Free to adapt for academic, research, and non-commercial prototyping.
