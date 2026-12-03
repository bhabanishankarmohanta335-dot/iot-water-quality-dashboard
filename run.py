"""
Convenience entry point for running the IoT Water Quality Monitoring System.
Usage:
    python run.py
"""
import os
import sys

project_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "water_quality_dashboard")
sys.path.insert(0, project_dir)

from app import app, init_db, get_local_ip

if __name__ == "__main__":
    init_db()
    local_ip = get_local_ip()
    print("=" * 70)
    print(" IoT-Based Low-Cost Water Quality Monitoring System - Web Dashboard ")
    print("=" * 70)
    print(f" * Server running on: http://127.0.0.1:5000")
    print(f" * ESP32 Wi-Fi Ingestion URL: http://{local_ip}:5000/api/sensor-data")
    print(f" * Dashboard Status Polling: http://127.0.0.1:5000/api/latest")
    print("=" * 70)
    app.run(host="0.0.0.0", port=5000, debug=False)
