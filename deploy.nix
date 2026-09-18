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
          COLLECTOR_PANEL_NOTIFY_URLS = "root:http://panel.rig-analytics.svc.cluster.local/internal/notify";
        };
      };
    };
  };
}
