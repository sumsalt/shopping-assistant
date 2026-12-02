import { deleteTasksHandler } from '../../tasks/engine/handlers'
import { stockService } from '../../tasks/kinds'

export default deleteTasksHandler(stockService)
