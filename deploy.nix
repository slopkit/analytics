{
  app = {
    name = "analytics";
    type = "dockerfile";
    env = {
      COLLECTOR_WRITE_KEYS = "root:sk_root";
      COLLECTOR_QUACK_TOKENS = "root:tok_root";
      COLLECTOR_INSTANCE = "root";
    };
    components = {
      collector = {
        dockerfile = "deploy/collector.Dockerfile";
        port = 80;
        extraPorts = [ 9494 ];
        deploy.strategy = "recreate";
        prefix = [ "/v1" ];
        healthPath = "/health";
        storage.enable = true;
        env = {
          COLLECTOR_HTTP_HOST = "0.0.0.0";
          COLLECTOR_HTTP_PORT = "80";
          COLLECTOR_DUCKDB_PATH = "/data/collector.duckdb";
          COLLECTOR_QUACK_URI = "quack:0.0.0.0:9494";
          COLLECTOR_QUACK_PROXY = "0";
          COLLECTOR_PANEL_NOTIFY_URLS = "root:http://panel/internal/notify";
        };
      };
      panel = {
        dockerfile = "deploy/panel.Dockerfile";
        port = 80;
        deploy.strategy = "recreate";
        prefix = [ "/" ];
        healthPath = "/health";
        storage.enable = true;
        env = {
          NODE_ENV = "production";
          PANEL_HTTP_HOST = "0.0.0.0";
          PANEL_HTTP_PORT = "80";
          PANEL_REPO = "/data/panel";
          PANEL_DUCKDB_PATH = "/data/panel.duckdb";
          PANEL_CACHE_DIR = "/data/cache";
          PANEL_QUACK_URI = "quack:collector:9494";
          PANEL_COLLECTOR_URL = "http://collector";
          PANEL_INSTANCE = "root";
          PANEL_QUACK_TOKEN = "tok_root";
        };
      };
    };
  };
}
