// Keep module initialisation outside the isolate startup CPU budget. The
// module loader reuses the application within the isolate, never a request.
const entry = {
  async fetch(request: Request, env: unknown, context: ExecutionContext) {
    const { default: application } = await import("./index");
    return application.fetch(request, env, context);
  },
  async scheduled(controller: ScheduledController, env: unknown, context: ExecutionContext) {
    const { default: application } = await import("./index");
    return application.scheduled(controller, env, context);
  },
};

export default entry;
