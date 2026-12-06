@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ========================================
echo  台股看盤 - 本機測試伺服器
echo  請用瀏覽器打開： http://localhost:8000
echo  要關閉伺服器：關掉這個黑色視窗即可
echo ========================================
start "" http://localhost:8000
python scripts\serve.py 8000
pause
