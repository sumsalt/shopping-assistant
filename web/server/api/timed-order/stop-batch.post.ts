import { stopTasksHandler } from '../../tasks/engine/handlers'
import { timedOrderService } from '../../tasks/kinds'

export default stopTasksHandler(timedOrderService)
