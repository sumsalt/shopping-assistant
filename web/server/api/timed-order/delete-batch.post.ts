import { deleteTasksHandler } from '../../tasks/engine/handlers'
import { timedOrderService } from '../../tasks/kinds'

export default deleteTasksHandler(timedOrderService)
