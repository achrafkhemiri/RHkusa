import { ArrayMaxSize, ArrayUnique, IsArray, IsUUID } from 'class-validator';

/** Binômes d'intérim d'un employé (liste complète) ; [] : aucun. */
export class UpdateEmployeeInterimsDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  interimEmployeeIds!: string[];
}
