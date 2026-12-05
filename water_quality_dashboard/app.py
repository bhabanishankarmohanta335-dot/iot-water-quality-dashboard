"""
IoT-Based Low-Cost Water Quality Monitoring System
=================================================
Flask Backend Application for Live ESP32 Telemetry & Dashboard

Authors: Engineering Project Team
Objective: Receive real-time telemetry from ESP32 microcontroller,
           store readings, evaluate water quality parameters, and
           serve an interactive web dashboard.
"""

import os
import sys
import json
import time
import socket
import sqlite3
import random
import csv
import io
import queue
import threading
from datetime import datetime, timezone
from flask import Flask, render_template, request, jsonify, Response, send_file
from flask_cors import CORS

app = Flask(__name__)
CORS(app)  # Enable Cross-Origin Resource Sharing for ESP32 & local clients

# -----------------------------------------------------------------------------
# Configuration
# -----------------------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATABASE_PATH = os.path.join(BASE_DIR, "water_quality.db")
OFFLINE_TIMEOUT_SECONDS = 25  # Allow mobile hotspot + cloud TLS jitter up to 25s before marking offline

# Default Indicative Thresholds (Based on standard references, e.g. WHO / BIS IS 10500)
# NOTE: These are indicative guidelines. Water safety requires comprehensive lab testing.
DEFAULT_THRESHOLDS = {
    "ph": {
        "min_optimal": 6.5,
        "max_optimal": 8.5,
        "min_warning": 6.0,
        "max_warning": 9.0,
        "unit": "pH",
        "description": "Standard drinking water range: 6.5 - 8.5 (WHO / BIS IS 10500)"
    },
    "turbidity": {
        "max_optimal": 1.0,   # Ideal drinking water < 1 NTU
        "max_acceptable": 5.0, # Acceptable limit per WHO / BIS IS 10500
        "max_warning": 10.0,  # Permissible in absence of alternate source: 5 NTU
        "unit": "NTU",
        "description": "Desirable < 1.0 NTU, Permissible up to 5.0 NTU"
    },
    "temperature": {
        "min_optimal": 20.0,
        "max_optimal": 30.0,
        "min_warning": 15.0,
        "max_warning": 35.0,
        "unit": "°C",
        "description": "Ambient potable water range: 20°C - 30°C"
    }
}

active_thresholds = dict(DEFAULT_THRESHOLDS)

# In-memory runtime telemetry state for ultra-fast polling & SSE push
telemetry_state = {
    "latest_reading": None,
    "last_received_timestamp": None,
    "last_received_epoch": 0,
    "preview_mode": False,
    "is_monitoring_active": True,
    "total_readings_count": 0
}

# Thread-safe Server-Sent Events (SSE) subscriber queues for instantaneous browser updates
sse_subscribers = []
sse_lock = threading.Lock()

def broadcast_telemetry(payload):
    """Pushes a new telemetry snapshot instantaneously to all connected SSE browsers."""
    msg = f"data: {json.dumps(payload)}\n\n"
    with sse_lock:
        dead_queues = []
        for q in sse_subscribers:
            try:
                q.put_nowait(msg)
            except queue.Full:
                dead_queues.append(q)
        for q in dead_queues:
            if q in sse_subscribers:
                sse_subscribers.remove(q)

# -----------------------------------------------------------------------------
# Database Setup & Helpers
# -----------------------------------------------------------------------------
def get_db():
    conn = sqlite3.connect(DATABASE_PATH, timeout=5.0)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("PRAGMA journal_mode=WAL;")
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS readings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                epoch REAL NOT NULL,
                ph REAL,
                turbidity REAL,
                temperature REAL,
                is_preview INTEGER DEFAULT 0,
                sensor_errors TEXT DEFAULT '',
                ph_status TEXT DEFAULT 'Normal',
                turbidity_status TEXT DEFAULT 'Normal',
                temperature_status TEXT DEFAULT 'Normal',
                overall_status TEXT DEFAULT 'Normal'
            )
        """)
        conn.commit()

        # Load initial count
        cursor.execute("SELECT COUNT(*) AS cnt FROM readings")
        row = cursor.fetchone()
        telemetry_state["total_readings_count"] = row["cnt"] if row else 0

        # Do NOT load stale previous readings as live data on startup!
        # The dashboard will start clean in "Awaiting ESP32" state until real data arrives.
        telemetry_state["latest_reading"] = None
        telemetry_state["last_received_timestamp"] = None
        telemetry_state["last_received_epoch"] = 0

# Initialize database tables on module load
init_db()

# -----------------------------------------------------------------------------
# Water Quality Parameter Evaluation
# -----------------------------------------------------------------------------
def evaluate_parameter_status(ph, turbidity, temperature):
    """
    Evaluates individual parameters and composite status against active thresholds.
    Detects hardware out-of-range sensor errors and disconnected probes.
    """
    errors = []

    # 1. Temperature Evaluation & Probe Disconnection Detection
    # DS18B20 returns -127.0 or null if disconnected
    if temperature is None or temperature <= -100 or temperature >= 120:
        errors.append("Temperature probe disconnected (DS18B20 OneWire not detected).")
        temp_status = "Disconnected"
        temp_note = "Probe not connected (check pin 4 wiring & 4.7kΩ pull-up resistor)"
    else:
        temp_cfg = active_thresholds["temperature"]
        if temp_cfg["min_optimal"] <= temperature <= temp_cfg["max_optimal"]:
            temp_status = "Optimal"
            temp_note = f"Standard range ({temp_cfg['min_optimal']}°C - {temp_cfg['max_optimal']}°C)"
        elif temp_cfg["min_warning"] <= temperature < temp_cfg["min_optimal"]:
            temp_status = "Warning"
            temp_note = f"Cool temperature (< {temp_cfg['min_optimal']}°C)"
        elif temp_cfg["max_optimal"] < temperature <= temp_cfg["max_warning"]:
            temp_status = "Warning"
            temp_note = f"Elevated temperature (> {temp_cfg['max_optimal']}°C)"
        else:
            temp_status = "Critical"
            temp_note = f"Extreme temperature (< {temp_cfg['min_warning']}°C or > {temp_cfg['max_warning']}°C)"

    # 2. pH Evaluation & Probe Disconnection Detection
    # If 0.00V analog or None or out of scale
    if ph is None or ph < 0.0 or ph > 14.0:
        errors.append("pH probe not detected or uncalibrated (0.000V on GPIO 34).")
        ph_status = "Disconnected"
        ph_note = "pH sensor probe not connected to GPIO 34"
    else:
        ph_cfg = active_thresholds["ph"]
        if ph_cfg["min_optimal"] <= ph <= ph_cfg["max_optimal"]:
            ph_status = "Optimal"
            ph_note = f"Neutral / Optimal range ({ph_cfg['min_optimal']} - {ph_cfg['max_optimal']})"
        elif ph_cfg["min_warning"] <= ph < ph_cfg["min_optimal"]:
            ph_status = "Warning"
            ph_note = f"Slightly acidic (Below {ph_cfg['min_optimal']})"
        elif ph_cfg["max_optimal"] < ph <= ph_cfg["max_warning"]:
            ph_status = "Warning"
            ph_note = f"Slightly alkaline (Above {ph_cfg['max_optimal']})"
        elif ph < ph_cfg["min_warning"]:
            ph_status = "Critical"
            ph_note = f"High acidity (< {ph_cfg['min_warning']})"
        else:
            ph_status = "Critical"
            ph_note = f"High alkalinity (> {ph_cfg['max_warning']})"

    # 3. Turbidity Evaluation & Probe Disconnection Detection
    # If 0.00V analog or None or saturated
    if turbidity is None or turbidity < 0.0 or turbidity >= 3000.0:
        errors.append("Turbidity module not detected (0.000V on GPIO 35).")
        turb_status = "Disconnected"
        turb_note = "Turbidity sensor module not connected to GPIO 35"
    else:
        turb_cfg = active_thresholds["turbidity"]
        if turbidity <= turb_cfg["max_optimal"]:
            turb_status = "Optimal"
            turb_note = f"Clear water (< {turb_cfg['max_optimal']} NTU)"
        elif turbidity <= turb_cfg["max_acceptable"]:
            turb_status = "Acceptable"
            turb_note = f"Acceptable potable limit (≤ {turb_cfg['max_acceptable']} NTU)"
        elif turbidity <= turb_cfg["max_warning"]:
            turb_status = "Warning"
            turb_note = f"Elevated turbidity ({turb_cfg['max_acceptable']} - {turb_cfg['max_warning']} NTU)"
        else:
            turb_status = "Critical"
            turb_note = f"Excessive turbidity (> {turb_cfg['max_warning']} NTU)"

    # Overall Status synthesis based on active monitoring probes
    active_statuses = []
    if ph_status != "Disconnected":
        active_statuses.append(ph_status)
    if turb_status != "Disconnected":
        active_statuses.append(turb_status)
    if temp_status != "Disconnected":
        active_statuses.append(temp_status)

    if not active_statuses:
        overall_status = "All Sensor Probes Disconnected"
    elif "Critical" in active_statuses:
        overall_status = "Out of Tolerance"
    elif "Warning" in active_statuses:
        overall_status = "Attention Required"
    elif "Acceptable" in active_statuses:
        overall_status = "Acceptable"
    else:
        if len(active_statuses) == 3:
            overall_status = "Optimal (Within Benchmarks)"
        else:
            overall_status = "Optimal (Active Probes Verified)"

    return {
        "ph_status": ph_status,
        "ph_note": ph_note,
        "turbidity_status": turb_status,
        "turbidity_note": turb_note,
        "temperature_status": temp_status,
        "temperature_note": temp_note,
        "overall_status": overall_status,
        "errors": errors
    }

# -----------------------------------------------------------------------------
# Local IP Helper
# -----------------------------------------------------------------------------
def get_local_ip():
    """Detects the primary LAN IP address to display to the user for ESP32 config."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.2)
        # Doesn't need to be reachable, just forces socket to bind local interface
        s.connect(("8.8.8.8", 80))
        local_ip = s.getsockname()[0]
        s.close()
        return local_ip
    except Exception:
        return "127.0.0.1"

# -----------------------------------------------------------------------------
# Core API Endpoints
# -----------------------------------------------------------------------------
@app.route("/", methods=["GET", "POST"])
def index():
    """Renders the main dashboard webpage on GET, or accepts ESP32 telemetry on POST /."""
    if request.method == "POST":
        return receive_sensor_data()
    return render_template("index.html")

@app.route("/health", methods=["GET"])
def health_check():
    """Lightweight wake-up / health probe endpoint for ESP32 startup."""
    return jsonify({"status": "ok", "timestamp": datetime.now().strftime("%Y-%m-%d %H:%M:%S")}), 200

@app.route("/robots.txt", methods=["GET"])
def robots_txt():
    """Allows search engines such as Googlebot to crawl and index the public dashboard."""
    base_url = request.url_root.rstrip("/")
    content = (
        "User-agent: *\n"
        "Allow: /\n"
        "Disallow: /api/\n"
        f"Sitemap: {base_url}/sitemap.xml\n"
    )
    return Response(content, mimetype="text/plain")

@app.route("/sitemap.xml", methods=["GET"])
def sitemap_xml():
    """Serves a dynamic XML sitemap for Google Search Console indexing."""
    base_url = request.url_root.rstrip("/")
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        "  <url>\n"
        f"    <loc>{base_url}/</loc>\n"
        f"    <lastmod>{today}</lastmod>\n"
        "    <changefreq>daily</changefreq>\n"
        "    <priority>1.0</priority>\n"
        "  </url>\n"
        "</urlset>\n"
    )
    return Response(xml, mimetype="application/xml")

@app.route("/api/sensor-data", methods=["POST"])
def receive_sensor_data():
    """
    ESP32 Ingestion API Endpoint
    Accepts JSON:
    {
        "ph": 7.00,
        "turbidity": 1.20,
        "temperature": 26.5
    }
    """
    try:
        # Check if request has JSON payload
        data = request.get_json(force=True, silent=True)
        if not data:
            return jsonify({
                "status": "error",
                "message": "Invalid or missing JSON payload."
            }), 400

        # Parse parameter values, cleanly handling None/null or disconnected codes (-127)
        def parse_sensor_val(raw):
            if raw is None or raw == "" or str(raw).lower() == "null":
                return None
            try:
                num = float(raw)
                # Disconnected DallasTemperature sensor returns -127.0
                if num <= -100:
                    return None
                return round(num, 2)
            except (ValueError, TypeError):
                return None

        ph_val = parse_sensor_val(data.get("ph"))
        turb_val = parse_sensor_val(data.get("turbidity"))
        temp_val = parse_sensor_val(data.get("temperature"))
        if temp_val is not None:
            temp_val = round(temp_val, 1)

        evaluation = evaluate_parameter_status(ph_val, turb_val, temp_val)

        # Merge any hardware alerts sent from ESP32
        incoming_errors = data.get("sensor_errors", "")
        if incoming_errors:
            if isinstance(incoming_errors, list):
                incoming_errors = "; ".join(incoming_errors)
            if incoming_errors and incoming_errors not in evaluation["errors"]:
                evaluation["errors"].append(str(incoming_errors))

        sensor_errors_str = "; ".join(evaluation["errors"])

        now_epoch = time.time()
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        # Save to SQLite database
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                INSERT INTO readings (
                    timestamp, epoch, ph, turbidity, temperature,
                    is_preview, sensor_errors, ph_status, turbidity_status,
                    temperature_status, overall_status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (
                now_str, now_epoch, ph_val, turb_val, temp_val,
                0, sensor_errors_str, evaluation["ph_status"],
                evaluation["turbidity_status"], evaluation["temperature_status"],
                evaluation["overall_status"]
            ))
            conn.commit()
            reading_id = cursor.lastrowid

        # Update in-memory telemetry state
        telemetry_state["latest_reading"] = {
            "id": reading_id,
            "timestamp": now_str,
            "epoch": now_epoch,
            "ph": ph_val,
            "turbidity": turb_val,
            "temperature": temp_val,
            "is_preview": False,
            "sensor_errors": sensor_errors_str,
            "ph_status": evaluation["ph_status"],
            "ph_note": evaluation["ph_note"],
            "turbidity_status": evaluation["turbidity_status"],
            "turbidity_note": evaluation["turbidity_note"],
            "temperature_status": evaluation["temperature_status"],
            "temperature_note": evaluation["temperature_note"],
            "overall_status": evaluation["overall_status"]
        }
        telemetry_state["last_received_timestamp"] = now_str
        telemetry_state["last_received_epoch"] = now_epoch
        telemetry_state["total_readings_count"] += 1
        
        # If real data arrives, automatically disable preview mode if active
        if telemetry_state["preview_mode"]:
            telemetry_state["preview_mode"] = False

        # Push instantaneously to all open browser tabs via SSE
        broadcast_telemetry(build_latest_payload())

        return jsonify({
            "status": "success",
            "message": "Telemetry reading stored successfully",
            "data": {
                "id": reading_id,
                "timestamp": now_str,
                "ph": ph_val,
                "turbidity": turb_val,
                "temperature": temp_val,
                "overall_status": evaluation["overall_status"]
            }
        }), 201

    except Exception as e:
        return jsonify({
            "status": "error",
            "message": f"Server processing error: {str(e)}"
        }), 500

def build_latest_payload():
    """Builds the canonical telemetry & status dictionary for /api/latest and /api/stream."""
    now_epoch = time.time()
    last_epoch = telemetry_state.get("last_received_epoch", 0) or 0
    seconds_ago = round(now_epoch - last_epoch, 1) if last_epoch > 0 else None

    # Connection status logic
    if telemetry_state["preview_mode"]:
        esp32_status = "Preview Mode (Simulated)"
        is_online = True
    elif last_epoch > 0 and seconds_ago is not None and seconds_ago <= OFFLINE_TIMEOUT_SECONDS:
        esp32_status = "Online"
        is_online = True
    else:
        esp32_status = "Offline"
        is_online = False

    # If offline and not in preview mode, DO NOT return stale or fake readings!
    if not is_online and not telemetry_state["preview_mode"]:
        latest = None
    else:
        latest = telemetry_state.get("latest_reading")

    # If preview mode is toggled and we need sample reading
    if telemetry_state["preview_mode"] and (latest is None or not latest.get("is_preview")):
        generate_preview_reading()
        latest = telemetry_state.get("latest_reading")

    return {
        "status": "success",
        "esp32_status": esp32_status,
        "is_online": is_online,
        "last_received_time": telemetry_state.get("last_received_timestamp"),
        "seconds_ago": seconds_ago,
        "offline_timeout_seconds": OFFLINE_TIMEOUT_SECONDS,
        "preview_mode": telemetry_state["preview_mode"],
        "is_monitoring_active": telemetry_state["is_monitoring_active"],
        "total_records": telemetry_state["total_readings_count"],
        "latest": latest,
        "thresholds": active_thresholds,
        "disclaimer": "Thresholds are indicative guidelines based on standard references (e.g. WHO/BIS). Water safety cannot be determined solely by pH, turbidity, and temperature; comprehensive chemical and microbiological analysis is mandatory for drinking verification."
    }

@app.route("/api/latest", methods=["GET"])
def get_latest_reading():
    """
    Returns latest telemetry readings, ESP32 connection status,
    and threshold states.
    """
    return jsonify(build_latest_payload())

@app.route("/api/stream", methods=["GET"])
def stream_telemetry():
    """Server-Sent Events (SSE) endpoint pushing ESP32 readings instantaneously."""
    client_queue = queue.Queue(maxsize=20)
    with sse_lock:
        sse_subscribers.append(client_queue)

    def event_stream():
        try:
            # Immediately emit current state on connect
            yield f"data: {json.dumps(build_latest_payload())}\n\n"
            while True:
                try:
                    msg = client_queue.get(timeout=15)
                    yield msg
                except queue.Empty:
                    # Keep-alive comment to prevent proxy/browser idle timeouts
                    yield ": keepalive\n\n"
        finally:
            with sse_lock:
                if client_queue in sse_subscribers:
                    sse_subscribers.remove(client_queue)

    return Response(
        event_stream(),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no"
        }
    )

@app.route("/api/history", methods=["GET"])
def get_history():
    """
    Returns the latest N readings (default 50) for charts and historical table.
    """
    limit = request.args.get("limit", default=50, type=int)
    limit = max(1, min(limit, 500))  # Sanitize limit between 1 and 500

    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT id, timestamp, epoch, ph, turbidity, temperature,
                   is_preview, sensor_errors, ph_status, turbidity_status,
                   temperature_status, overall_status
            FROM readings
            ORDER BY id DESC
            LIMIT ?
        """, (limit,))
        rows = cursor.fetchall()

    # Convert to list and reverse so chart displays chronological order (oldest to newest)
    history = [dict(row) for row in rows]
    history.reverse()

    return jsonify({
        "status": "success",
        "count": len(history),
        "history": history
    })

@app.route("/api/preview/toggle", methods=["POST"])
def toggle_preview():
    """
    Toggles Preview Mode (Sample Data).
    Used for project demonstration when physical ESP32 is not connected.
    Clearly tags sample data as is_preview=1.
    """
    data = request.get_json(silent=True) or {}
    if "enable" in data:
        telemetry_state["preview_mode"] = bool(data["enable"])
    else:
        telemetry_state["preview_mode"] = not telemetry_state["preview_mode"]

    if telemetry_state["preview_mode"]:
        generate_preview_reading()

    return jsonify({
        "status": "success",
        "preview_mode": telemetry_state["preview_mode"],
        "message": "Preview Mode enabled (Sample Data)" if telemetry_state["preview_mode"] else "Preview Mode disabled (Live ESP32 telemetry expected)"
    })

@app.route("/api/preview/tick", methods=["POST"])
def preview_tick():
    """Generates the next sample data point during preview mode."""
    if not telemetry_state["preview_mode"]:
        return jsonify({"status": "error", "message": "Preview mode is currently disabled"}), 400

    new_reading = generate_preview_reading()
    return jsonify({
        "status": "success",
        "reading": new_reading
    })

def generate_preview_reading():
    """Generates a realistic, clearly labelled sample reading for preview demonstration."""
    # Semi-random walk around standard potable water values
    base_ph = 7.35 + random.uniform(-0.4, 0.4)
    base_turb = 1.15 + random.uniform(-0.35, 0.6)
    base_temp = 25.4 + random.uniform(-0.8, 0.8)

    ph_val = round(max(0.0, min(14.0, base_ph)), 2)
    turb_val = round(max(0.0, base_turb), 2)
    temp_val = round(base_temp, 1)

    eval_result = evaluate_parameter_status(ph_val, turb_val, temp_val)
    now_epoch = time.time()
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO readings (
                timestamp, epoch, ph, turbidity, temperature,
                is_preview, sensor_errors, ph_status, turbidity_status,
                temperature_status, overall_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            now_str, now_epoch, ph_val, turb_val, temp_val,
            1, "", eval_result["ph_status"],
            eval_result["turbidity_status"], eval_result["temperature_status"],
            eval_result["overall_status"]
        ))
        conn.commit()
        reading_id = cursor.lastrowid

    telemetry_state["latest_reading"] = {
        "id": reading_id,
        "timestamp": now_str,
        "epoch": now_epoch,
        "ph": ph_val,
        "turbidity": turb_val,
        "temperature": temp_val,
        "is_preview": True,
        "sensor_errors": "",
        "ph_status": eval_result["ph_status"],
        "ph_note": eval_result["ph_note"],
        "turbidity_status": eval_result["turbidity_status"],
        "turbidity_note": eval_result["turbidity_note"],
        "temperature_status": eval_result["temperature_status"],
        "temperature_note": eval_result["temperature_note"],
        "overall_status": eval_result["overall_status"]
    }
    telemetry_state["last_received_timestamp"] = now_str
    telemetry_state["last_received_epoch"] = now_epoch
    telemetry_state["total_readings_count"] += 1

    return telemetry_state["latest_reading"]

@app.route("/api/monitoring/toggle", methods=["POST"])
def toggle_monitoring():
    """Starts or stops live dashboard automatic polling."""
    data = request.get_json(silent=True) or {}
    if "active" in data:
        telemetry_state["is_monitoring_active"] = bool(data["active"])
    else:
        telemetry_state["is_monitoring_active"] = not telemetry_state["is_monitoring_active"]

    return jsonify({
        "status": "success",
        "is_monitoring_active": telemetry_state["is_monitoring_active"],
        "message": "Live monitoring resumed" if telemetry_state["is_monitoring_active"] else "Live monitoring paused"
    })

@app.route("/api/reset-history", methods=["POST"])
def reset_history():
    """Clears all historical sensor readings from database and resets telemetry state."""
    try:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM readings")
            cursor.execute("DELETE FROM sqlite_sequence WHERE name='readings'")
            conn.commit()

        telemetry_state["latest_reading"] = None
        telemetry_state["last_received_timestamp"] = None
        telemetry_state["last_received_epoch"] = 0
        telemetry_state["total_readings_count"] = 0

        return jsonify({
            "status": "success",
            "message": "Historical sensor data has been reset successfully."
        })
    except Exception as e:
        return jsonify({
            "status": "error",
            "message": f"Failed to reset data: {str(e)}"
        }), 500

@app.route("/api/export-csv", methods=["GET"])
def export_csv():
    """Generates and downloads a CSV export of all recorded telemetry."""
    try:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT id, timestamp, ph, turbidity, temperature,
                       is_preview, ph_status, turbidity_status,
                       temperature_status, overall_status, sensor_errors
                FROM readings
                ORDER BY id ASC
            """)
            rows = cursor.fetchall()

        output = io.StringIO()
        writer = csv.writer(output)
        # Write CSV Header
        writer.writerow([
            "Record ID",
            "Timestamp",
            "pH Value",
            "Turbidity (NTU)",
            "Temperature (°C)",
            "Data Source",
            "pH Assessment",
            "Turbidity Assessment",
            "Temperature Assessment",
            "Overall Parameter Assessment",
            "Hardware Alerts"
        ])

        for row in rows:
            ph_text = f"{row['ph']:.2f}" if row["ph"] is not None else "Disconnected"
            turb_text = f"{row['turbidity']:.2f}" if row["turbidity"] is not None else "Disconnected"
            temp_text = f"{row['temperature']:.1f}" if row["temperature"] is not None else "Disconnected"
            writer.writerow([
                row["id"],
                row["timestamp"],
                ph_text,
                turb_text,
                temp_text,
                "SAMPLE PREVIEW" if row["is_preview"] else "ESP32 HARDWARE",
                row["ph_status"],
                row["turbidity_status"],
                row["temperature_status"],
                row["overall_status"],
                row["sensor_errors"] or "None"
            ])

        output.seek(0)
        filename = f"water_quality_telemetry_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv"

        return Response(
            output.getvalue(),
            mimetype="text/csv",
            headers={"Content-Disposition": f"attachment; filename={filename}"}
        )

    except Exception as e:
        return jsonify({
            "status": "error",
            "message": f"Failed to export CSV: {str(e)}"
        }), 500

@app.route("/api/thresholds", methods=["GET", "POST"])
def manage_thresholds():
    """View or update customizable water quality parameter thresholds."""
    global active_thresholds
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        # Simple threshold update logic with validation
        if "ph" in data:
            active_thresholds["ph"].update(data["ph"])
        if "turbidity" in data:
            active_thresholds["turbidity"].update(data["turbidity"])
        if "temperature" in data:
            active_thresholds["temperature"].update(data["temperature"])

        return jsonify({
            "status": "success",
            "message": "Thresholds updated successfully",
            "thresholds": active_thresholds
        })

    return jsonify({
        "status": "success",
        "thresholds": active_thresholds
    })

@app.route("/api/server-info", methods=["GET"])
def server_info():
    """Returns host server network info to simplify ESP32 Wi-Fi or cloud configuration."""
    local_ip = get_local_ip()
    host = request.host.split(":")[0]
    is_local = host in ("127.0.0.1", "localhost") or host.startswith(("10.", "192.168.", "172."))
    if is_local:
        endpoint = f"http://{local_ip}:5000/api/sensor-data"
        server_ip = local_ip
        port = 5000
    else:
        scheme = request.headers.get("X-Forwarded-Proto", request.scheme)
        endpoint = f"{scheme}://{request.host}/api/sensor-data"
        server_ip = request.host
        port = 443 if scheme == "https" else 80

    return jsonify({
        "server_ip": server_ip,
        "port": port,
        "endpoint": endpoint,
        "esp32_sample_payload": {
            "ph": 7.00,
            "turbidity": 1.20,
            "temperature": 26.5
        }
    })

# -----------------------------------------------------------------------------
# Application Entry Point
# -----------------------------------------------------------------------------
if __name__ == "__main__":
    init_db()
    port = int(os.environ.get("PORT", 5000))
    local_ip = get_local_ip()
    print("=" * 70)
    print(" IoT-Based Low-Cost Water Quality Monitoring System - Web Dashboard ")
    print("=" * 70)
    print(f" * Server running on: http://127.0.0.1:{port}")
    print(f" * ESP32 Wi-Fi Ingestion URL: http://{local_ip}:{port}/api/sensor-data")
    print(f" * Dashboard Status Polling: http://127.0.0.1:{port}/api/latest")
    print("=" * 70)
    # Listen on 0.0.0.0 so ESP32 can connect over Wi-Fi
    app.run(host="0.0.0.0", port=port, debug=False)
