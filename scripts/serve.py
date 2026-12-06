"""本機測試伺服器：跟 python -m http.server 一樣，但叫瀏覽器每次都重新確認檔案，
避免程式更新後瀏覽器還在用舊的快取。用法：python scripts/serve.py [port]"""
import http.server, os, sys, functools

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def log_message(self, fmt, *args):   # 只印錯誤，畫面比較乾淨
        if len(args) > 1 and str(args[1])[:1] in '45':
            super().log_message(fmt, *args)


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    handler = functools.partial(NoCacheHandler, directory=ROOT)
    with http.server.ThreadingHTTPServer(('127.0.0.1', port), handler) as httpd:
        print(f'伺服器已啟動： http://localhost:{port}  （關掉這個視窗即停止）', flush=True)
        httpd.serve_forever()
